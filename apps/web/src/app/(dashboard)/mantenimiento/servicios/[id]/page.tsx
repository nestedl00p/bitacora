import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { EventEditForm } from "@/components/event-edit-form";
import { LinkedPayments } from "@/components/linked-payments";
import { Badge, Card, PageTitle, SectionTitle, TextArea } from "@/components/ui";
import { INSPECTION_SYSTEMS, isFinding, repairDowntime } from "@bitacora/maintenance";
import { formatDateTime, formatDuration, formatHours } from "@/lib/format";
import { centsToInput } from "@/lib/money";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteMaintenance, resolveFinding, updateMaintenance } from "../../actions";

export const metadata: Metadata = { title: "Servicio" };

const CONDITION_TONE = { operational: "good", restricted: "warn", down: "bad" } as const;
const RATING_TONE = { good: "good", attention: "warn", failed: "bad", na: "neutral" } as const;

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
      "id, machine_id, kind, performed_at, hour_meter, notes, cost_cents, condition, machines(name), maintenance_schedules(name), downtime_events(id, started_at, ended_at, reason_code), part_usages(id, quantity, unit_cost_cents, parts(id, name, unit)), inspection_items!inspection_items_event_fk(id, item, rating, note, resolved_at, resolved_by, resolution_note, resolver:maintenance_events!inspection_items_resolved_by_event_fk(id, performed_at))",
    )
    .eq("id", id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!e) notFound();
  const ti = await getTranslations("maintenance.inspection");
  const resolverIds = [...new Set(e.inspection_items.flatMap((i) => (i.resolved_by ? [i.resolved_by] : [])))];
  const { data: resolvers } = resolverIds.length
    ? await supabase.from("org_members").select("user_id, display_name").eq("org_id", m.orgId).in("user_id", resolverIds)
    : { data: [] };
  const resolverName = new Map((resolvers ?? []).map((r) => [r.user_id, r.display_name]));
  const byItem = new Map(e.inspection_items.map((i) => [i.item, i]));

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
        back={{ href: `/flota/${e.machine_id}?seccion=mantenimiento`, label: e.machines?.name ?? "" }}
        action={e.cost_cents === null ? <Badge tone="warn">{t("noCost")}</Badge> : <Badge tone={e.kind === "repair" ? "bad" : "info"}>{t(`kinds.${e.kind}`)}</Badge>}
      >
        {e.machines?.name} · {title}
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">
            {formatDateTime(e.performed_at, m.timezone)} · {formatHours(Number(e.hour_meter))}
          </p>
          {e.condition && (
            <p className="flex flex-wrap items-center gap-2 pb-1">
              <span className="font-medium">{ti("condition")}:</span>
              <Badge tone={CONDITION_TONE[e.condition]}>{ti(`conditions.${e.condition}`)}</Badge>
            </p>
          )}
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

        <section>
          <SectionTitle>{ti("title")}</SectionTitle>
          {e.inspection_items.length === 0 ? (
            <p className="text-sm text-muted">{ti("notRecorded")}</p>
          ) : (
            <div className="space-y-4">
              {INSPECTION_SYSTEMS.map((system) => {
                const items = system.items.flatMap((key) => {
                  const i = byItem.get(key);
                  return i ? [i] : [];
                });
                if (!items.length) return null;
                return (
                  <div key={system.key}>
                    <p className="mb-1.5 text-xs font-bold uppercase tracking-wider text-muted">{ti(`systems.${system.key}`)}</p>
                    <ul className="divide-y divide-border rounded-2xl border-2 border-border bg-surface px-4 text-sm">
                      {items.map((i) => (
                        <li key={i.id} className="space-y-1.5 py-2.5">
                          <div className="flex items-start justify-between gap-3">
                            <span className={isFinding(i.rating) ? "font-semibold" : ""}>{ti(`items.${i.item}`)}</span>
                            <Badge tone={RATING_TONE[i.rating]}>{ti(`ratingNames.${i.rating}`)}</Badge>
                          </div>
                          {i.note && <p>{i.note}</p>}
                          {isFinding(i.rating) &&
                            (i.resolved_at ? (
                              <p className="text-good">
                                {i.resolver ? (
                                  <Link href={`/mantenimiento/servicios/${i.resolver.id}`} className="hover:underline">
                                    {ti("resolvedByEvent", { date: formatDateTime(i.resolver.performed_at, m.timezone) })}
                                  </Link>
                                ) : i.resolved_by && resolverName.get(i.resolved_by) ? (
                                  ti("resolvedBy", { date: formatDateTime(i.resolved_at, m.timezone), name: resolverName.get(i.resolved_by)! })
                                ) : (
                                  ti("resolved", { date: formatDateTime(i.resolved_at, m.timezone) })
                                )}
                                {i.resolution_note && ` · ${i.resolution_note}`}
                              </p>
                            ) : (
                              <ActionButton action={resolveFinding.bind(null, i.id)} label={ti("resolve")}>
                                <TextArea label={tc("optional", { label: ti("resolutionNote") })} name="resolutionNote" maxLength={1000} rows={2} />
                              </ActionButton>
                            ))}
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
              <p className="text-xs text-muted">{ti("fixed")}</p>
            </div>
          )}
        </section>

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
