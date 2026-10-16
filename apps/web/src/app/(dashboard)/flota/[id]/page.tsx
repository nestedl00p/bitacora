import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { DowntimeForm } from "@/components/downtime-form";
import { DowntimeRow } from "@/components/downtime-row";
import { Badge, Card, LinkButton, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { appOrigin } from "@/lib/origin";
import { qrMatrix, qrPath, reporterUrl } from "@/lib/qr/code";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { closeDowntime, openDowntime } from "../../paros/actions";
import { newQrCode, setRetired } from "../actions";
import { MachineForm } from "../machine-form";

export const metadata: Metadata = { title: "Máquina" };

const TONE = { available: "good", rented: "neutral", down: "bad", retired: "neutral" } as const;
const RECENT_EVENTS = 20;

export default async function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const td = await getTranslations("downtime");
  const supabase = await createClient();
  const [{ data: machine }, { data: categories }, { data: events }] = await Promise.all([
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
  ]);
  if (!machine) notFound();

  const contracts = [
    ...new Map(machine.contract_machines.flatMap((cm) => (cm.contracts ? [[cm.contracts.id, cm.contracts] as const] : []))).values(),
  ].sort((a, b) => b.start_at.localeCompare(a.start_at));
  const retired = machine.status === "retired";
  const now = requestTime();
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const open = events?.find((e) => e.ended_at === null);
  const url = reporterUrl(await appOrigin(), machine.qr_token);
  const qr = qrMatrix(url);

  return (
    <>
      <PageTitle back={{ href: "/flota", label: t("title") }} action={<Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>}>
        {machine.name}
      </PageTitle>
      <div className="space-y-6">
        <section>
          <SectionTitle>{td("title")}</SectionTitle>
          {open && (
            <Card className="mb-2 space-y-2 border-red-500/40">
              <p className="font-medium">
                {td("openSince", { date: formatDateTime(open.started_at, m.timezone) })} ·{" "}
                {td.has(`reasons.${open.reason_code}`) ? td(`reasons.${open.reason_code}`) : open.reason_code}
              </p>
              <ActionButton action={closeDowntime.bind(null, open.id)} label={td("closeNow")} variant="primary" />
              <p className="text-xs text-muted">{td("closeNowHint")}</p>
            </Card>
          )}
          {!retired && (
            <details className="mb-2 rounded-xl border border-border bg-surface p-4">
              <summary className="cursor-pointer font-medium">{td("new")}</summary>
              <div className="mt-3">
                <DowntimeForm
                  key={open?.id ?? events?.length ?? 0}
                  action={openDowntime.bind(null, machine.id)}
                  submitLabel={td("new")}
                  maxAt={nowInput}
                  values={{ startedAt: nowInput, reason: "" }}
                />
              </div>
            </details>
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

        {!retired && (
          <section>
            <SectionTitle>{t("qr")}</SectionTitle>
            <Card className="flex flex-col gap-4 sm:flex-row sm:items-start">
              <svg
                viewBox={`-2 -2 ${qr.size + 4} ${qr.size + 4}`}
                className="size-40 shrink-0 self-center rounded-lg bg-white p-1"
                role="img"
                aria-label={t("qr")}
                shapeRendering="crispEdges"
              >
                <path d={qrPath(qr)} fill="#000" />
              </svg>
              <div className="min-w-0 space-y-3 text-sm">
                <p className="text-muted">{t("qrHint")}</p>
                <p className="break-all font-mono text-xs">{url}</p>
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
