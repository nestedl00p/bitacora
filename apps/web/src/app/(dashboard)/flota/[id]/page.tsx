import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { DowntimeForm } from "@/components/downtime-form";
import { DowntimeRow } from "@/components/downtime-row";
import { ReadingForm } from "@/components/reading-form";
import { ServiceForm } from "@/components/service-form";
import { Badge, Card, Disclosure, LinkButton, PageTitle, RowLink, SectionTitle } from "@/components/ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { dueForMachine, schedulesForMachine } from "@bitacora/maintenance";
import { loadDueInputs } from "@/lib/maintenance-data";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { appOrigin } from "@/lib/origin";
import { qrMatrix, qrPath, reporterUrl } from "@/lib/qr/code";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { saveReading } from "../../lecturas/actions";
import { saveService } from "../../mantenimiento/actions";
import { closeDowntime, openDowntime } from "../../paros/actions";
import { newQrCode, setRetired } from "../actions";
import { MachineForm } from "../machine-form";

export const metadata: Metadata = { title: "Máquina" };

const TONE = { available: "good", rented: "info", down: "bad", retired: "neutral" } as const;
const RECENT_EVENTS = 20;
const RECENT_READINGS = 40;
const RECENT_SERVICES = 20;

export default async function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const td = await getTranslations("downtime");
  const tr = await getTranslations("readings");
  const tm = await getTranslations("maintenance");
  const tq = await getTranslations("qr.readingKinds");
  const supabase = await createClient();
  const now = requestTime();
  const [{ data: machine }, { data: categories }, { data: events }, { data: readings }, { data: services }, dueInputs] = await Promise.all([
    supabase
      .from("machines")
      .select(
        "id, name, serial, status, category_id, qr_token, contract_machines(contracts(id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name))))",
      )
      .eq("id", id)
      .eq("org_id", m.orgId)
      .maybeSingle(),
    supabase.from("machine_categories").select("id, name").eq("org_id", m.orgId).order("name"),
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code, customer_status, source, notes, contracts(customers(name))")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .order("started_at", { ascending: false })
      .limit(RECENT_EVENTS),
    supabase
      .from("usage_readings")
      .select("id, kind, read_at, hour_meter, flags, photo_path, reviewed_at")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .order("read_at", { ascending: false })
      .limit(RECENT_READINGS),
    supabase
      .from("maintenance_events")
      .select("id, schedule_id, performed_at, hour_meter, notes, cost_cents")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .order("performed_at", { ascending: false })
      .limit(RECENT_SERVICES),
    // The list above is only the recent rows; service-due math needs the full history.
    loadDueInputs(supabase, m.orgId, now, id),
  ]);
  if (!machine) notFound();

  const contracts = [
    ...new Map(machine.contract_machines.flatMap((cm) => (cm.contracts ? [[cm.contracts.id, cm.contracts] as const] : []))).values(),
  ].sort((a, b) => b.start_at.localeCompare(a.start_at));
  const retired = machine.status === "retired";
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const open = events?.find((e) => e.ended_at === null);
  const url = reporterUrl(await appOrigin(), machine.qr_token);
  const qr = qrMatrix(url);
  const dues = dueForMachine({ id, categoryId: machine.category_id }, dueInputs.schedules, dueInputs.services, dueInputs.readings, now);
  const lastHours = readings?.[0] ? String(Number(readings[0].hour_meter)) : "";
  const forMachine = schedulesForMachine({ id, categoryId: machine.category_id }, dueInputs.schedules);

  return (
    <>
      <PageTitle back={{ href: "/flota", label: t("title") }} action={<Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>}>
        {machine.name}
      </PageTitle>
      <div className="space-y-6">
        <section>
          <SectionTitle>{td("title")}</SectionTitle>
          {open && (
            <Card className="mb-2 space-y-2 border-l-4 border-bad bg-bad-soft/40">
              <p className="font-semibold">
                {td("openSince", { date: formatDateTime(open.started_at, m.timezone) })} ·{" "}
                {td.has(`reasons.${open.reason_code}`) ? td(`reasons.${open.reason_code}`) : open.reason_code}
              </p>
              <ActionButton action={closeDowntime.bind(null, open.id)} label={td("closeNow")} variant="primary" />
              <p className="text-xs text-muted">{td("closeNowHint")}</p>
            </Card>
          )}
          {!retired && (
            <Disclosure summary={td("new")} className="mb-2">
              <DowntimeForm
                key={open?.id ?? events?.length ?? 0}
                action={openDowntime.bind(null, machine.id)}
                submitLabel={td("new")}
                maxAt={nowInput}
                values={{ startedAt: nowInput, reason: "" }}
              />
            </Disclosure>
          )}
          {!events?.length && <p className="text-sm text-muted">{td("empty")}</p>}
          <ul className="space-y-2">
            {events?.map((e) => (
              <li key={e.id}>
                <DowntimeRow event={e} timezone={m.timezone} now={now} />
              </li>
            ))}
          </ul>
        </section>

        <section>
          <SectionTitle>{tm("title")}</SectionTitle>
          {dues.map((d) => (
            <Card key={d.scheduleId} className={`mb-2 ${d.status === "overdue" ? "border-l-4 border-bad" : d.status === "due_soon" ? "border-l-4 border-warn" : ""}`}>
              <p className="font-semibold">{d.name}</p>
              <p className="text-sm">
                {d.remaining <= 0 ? tm("overdueBy", { hours: formatHours(-d.remaining).replace(" h", "") }) : tm("remaining", { hours: formatHours(d.remaining).replace(" h", "") })}
                {d.estimatedDays !== null && ` · ${tm("eta", { days: Math.ceil(d.estimatedDays) })}`}
              </p>
              <p className="text-sm text-muted">{tm("nextDue", { hours: formatHours(d.nextDue).replace(" h", "") })}</p>
            </Card>
          ))}
          {!retired && forMachine.length > 0 && (
            <Disclosure summary={tm("record")} className="mb-2">
              <ServiceForm
                action={saveService.bind(null, machine.id)}
                schedules={forMachine.map((s) => ({ id: s.id, name: s.name }))}
                defaultAt={nowInput}
                defaultHours={lastHours}
              />
            </Disclosure>
          )}
          {services && services.length > 0 && (
            <ul className="mt-2 divide-y divide-border text-sm">
              {services.map((s) => (
                <li key={s.id} className="py-2">
                  {formatDateTime(s.performed_at, m.timezone)} · {formatHours(Number(s.hour_meter))}
                  {s.notes ? ` · ${s.notes}` : ""}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <SectionTitle>{tr("title")}</SectionTitle>
          {!retired && (
            <Disclosure summary={tr("new")} className="mb-2">
              <ReadingForm action={saveReading.bind(null, machine.id)} submitLabel={tr("new")} maxAt={nowInput} values={{ at: nowInput, hourMeter: lastHours }} />
            </Disclosure>
          )}
          {!readings?.length && <p className="text-sm text-muted">{tr("empty")}</p>}
          <ul className="space-y-2">
            {readings?.map((r) => (
              <li key={r.id}>
                <RowLink href={`/lecturas/${r.id}`}>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold">{formatHours(Number(r.hour_meter))}</p>
                      <p className="text-sm text-muted">
                        {tq(r.kind)} · {formatDateTime(r.read_at, m.timezone)}
                      </p>
                    </div>
                    {r.flags.length > 0 && !r.reviewed_at && <Badge tone="warn">{tr("needsReview")}</Badge>}
                  </div>
                </RowLink>
              </li>
            ))}
          </ul>
        </section>

        {!retired && (
          <section>
            <SectionTitle>{t("qr")}</SectionTitle>
            <Card className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <svg
                viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
                className="size-40 shrink-0 self-center rounded-xl border border-border bg-white p-2"
                role="img"
                aria-label={t("qr")}
                shapeRendering="crispEdges"
              >
                <path d={qrPath(qr)} fill="#000" />
              </svg>
              <div className="min-w-0 space-y-3 text-sm">
                <p className="text-muted">{t("qrHint")}</p>
                <p className="break-all rounded-lg bg-surface-raised px-2 py-1.5 font-mono text-xs">{url}</p>
                <div className="flex flex-wrap gap-2">
                  <LinkButton href={`/flota/etiquetas?id=${machine.id}`} prefetch={false} target="_blank">
                    {t("labelPdf")}
                  </LinkButton>
                  <LinkButton href={`/m/${machine.qr_token}`} prefetch={false} target="_blank">
                    {t("openReporter")}
                  </LinkButton>
                </div>
                {m.role === "owner" && <ActionButton action={newQrCode.bind(null, machine.id)} label={t("newQr")} confirm={t("newQrConfirm")} />}
              </div>
            </Card>
          </section>
        )}

        <MachineForm machine={machine} categories={categories ?? []} />

        {!MAINTENANCE_ONLY && (
          <section>
            <SectionTitle>{t("history")}</SectionTitle>
            {contracts.length === 0 && <p className="text-sm text-muted">{t("noHistory")}</p>}
            <ul className="space-y-2">
              {contracts.map((c) => (
                <li key={c.id}>
                  <ContractRow contract={c} timezone={m.timezone} />
                </li>
              ))}
            </ul>
          </section>
        )}

        {retired ? (
          <ActionButton action={setRetired.bind(null, machine.id, false)} label={t("reactivate")} />
        ) : (
          machine.status === "available" && (
            <section className="space-y-2">
              <p className="text-sm text-muted">{t("retireHint")}</p>
              <ActionButton action={setRetired.bind(null, machine.id, true)} label={t("retire")} variant="danger" />
            </section>
          )
        )}
      </div>
    </>
  );
}
