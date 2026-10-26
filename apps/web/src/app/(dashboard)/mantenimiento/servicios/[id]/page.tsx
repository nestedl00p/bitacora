import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { EventEditForm } from "@/components/event-edit-form";
import { LinkedPayments } from "@/components/linked-payments";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { repairDowntime } from "@bitacora/maintenance";
import { formatDateTime, formatDuration, formatHours } from "@/lib/format";
import { centsToInput } from "@/lib/money";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteMaintenance, updateMaintenance } from "../../actions";

export const metadata: Metadata = { title: "Servicio" };

export default async function MaintenanceEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("maintenance");
  const td = await getTranslations("downtime");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: e } = await supabase
    .from("maintenance_events")
    .select(
      "id, machine_id, kind, performed_at, hour_meter, notes, cost_cents, machines(name), maintenance_schedules(name), downtime_events(id, started_at, ended_at, reason_code), part_usages(id, quantity, unit_cost_cents, parts(id, name, unit))",
    )
    .eq("id", id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!e) notFound();

  const { data: orders } = e.downtime_events
    ? await supabase.from("part_orders").select("ordered_at, received_at, status").eq("org_id", m.orgId).eq("machine_id", e.machine_id)
    : { data: null };
  const stopped = e.downtime_events
    ? repairDowntime(
        { startedAt: Date.parse(e.downtime_events.started_at), endedAt: e.downtime_events.ended_at ? Date.parse(e.downtime_events.ended_at) : null, reasonCode: e.downtime_events.reason_code },
        (orders ?? []).map((o) => ({ orderedAt: Date.parse(o.ordered_at), receivedAt: o.received_at ? Date.parse(o.received_at) : null, status: o.status })),
        requestTime(),
      )
    : null;
  const partsCents = e.part_usages.reduce((sum, u) => sum + Math.round(Number(u.quantity) * u.unit_cost_cents), 0);
  const nowInput = isoToLocalInput(new Date(requestTime()).toISOString(), m.timezone);
  const title = e.kind === "repair" ? t("kinds.repair") : (e.maintenance_schedules?.name ?? t("kinds.service"));

  return (
    <>
      <PageTitle
        back={{ href: `/flota/${e.machine_id}`, label: e.machines?.name ?? "" }}
        action={e.cost_cents === null ? <Badge tone="warn">{t("noCost")}</Badge> : <Badge tone={e.kind === "repair" ? "bad" : "info"}>{t(`kinds.${e.kind}`)}</Badge>}
      >
        {e.machines?.name} · {title}
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">
            {formatDateTime(e.performed_at, m.timezone)} · {formatHours(Number(e.hour_meter))}
          </p>
          <p>{t("laborCost", { amount: e.cost_cents === null ? "—" : money(e.cost_cents) })}</p>
          <p>{t("partsCost", { amount: money(partsCents) })}</p>
          {e.cost_cents !== null && <p className="font-semibold">{t("totalCost", { amount: money(e.cost_cents + partsCents) })}</p>}
          {e.downtime_events && (
            <p>
              <Link href={`/paros/${e.downtime_events.id}`} className="text-accent hover:underline">
                {t("fixedStopLink", {
                  reason: td.has(`reasons.${e.downtime_events.reason_code}`) ? td(`reasons.${e.downtime_events.reason_code}`) : e.downtime_events.reason_code,
                  date: formatDateTime(e.downtime_events.started_at, m.timezone),
                })}
              </Link>
            </p>
          )}
          {stopped && (
            <p>
              {t(stopped.ongoing ? "stoppedOngoing" : "stopped", { total: formatDuration(stopped.totalMs) })}
              {stopped.waitingMs > 0 && ` · ${t("waitingParts", { time: formatDuration(stopped.waitingMs), work: formatDuration(stopped.workMs) })}`}
            </p>
          )}
        </Card>

        {e.part_usages.length > 0 && (
          <section>
            <SectionTitle>{t("partsUsed")}</SectionTitle>
            <ul className="divide-y divide-border rounded-2xl border-2 border-border bg-surface px-4 text-sm">
              {e.part_usages.map((u) => (
                <li key={u.id} className="flex justify-between gap-3 py-2.5">
                  <Link href={`/mantenimiento/repuestos/${u.parts?.id}`} className="font-semibold hover:text-accent">
                    {u.parts?.name}
                  </Link>
                  <span className="text-muted">
                    {Number(u.quantity)} {u.parts?.unit} × {money(u.unit_cost_cents)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-2 text-xs text-muted">{t("partsFixed")}</p>
          </section>
        )}

        <LinkedPayments kind="repair" id={e.id} orgId={m.orgId} timezone={m.timezone} />

        <section>
          <SectionTitle>{tc("edit")}</SectionTitle>
          <Card>
            <EventEditForm
              action={updateMaintenance.bind(null, e.id)}
              kind={e.kind}
              maxAt={nowInput}
              values={{
                performedAt: isoToLocalInput(e.performed_at, m.timezone),
                hourMeter: String(Number(e.hour_meter)),
                cost: centsToInput(e.cost_cents),
                notes: e.notes ?? "",
              }}
            />
          </Card>
        </section>

        {m.role === "owner" && (
          <ActionButton action={deleteMaintenance.bind(null, e.id, e.machine_id)} label={t("delete")} variant="danger" confirm={t("deleteConfirm")} />
        )}
      </div>
    </>
  );
}
