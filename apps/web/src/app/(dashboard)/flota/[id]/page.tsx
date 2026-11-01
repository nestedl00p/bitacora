import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { ContractRow } from "@/components/contract-row";
import { DowntimeForm } from "@/components/downtime-form";
import { DowntimeRow } from "@/components/downtime-row";
import { ReadingForm } from "@/components/reading-form";
import { FuelForm } from "@/components/fuel-form";
import { MaintenanceForm } from "@/components/maintenance-form";
import { ScheduleEditor } from "@/components/schedule-editor";
import { Badge, Card, Disclosure, LinkButton, PageTitle, RowLink, SectionTitle } from "@/components/ui";
import { money } from "@bitacora/billing";
import { formatDate, formatDateTime, formatDuration, formatHours } from "@/lib/format";
import {
  averageFuelRate,
  dueForMachine,
  repairDowntime,
  fuelRates,
  localDate,
  meanBetweenRepairs,
  repairDurability,
  schedulesForMachine,
  serviceParts,
  yearSummary,
} from "@bitacora/maintenance";
import { loadCostInputs } from "@/lib/costs-data";
import { fromLiters, fuelSymbol, rateIn } from "@/lib/fuel";
import { loadDueInputs } from "@/lib/maintenance-data";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { appOrigin } from "@/lib/origin";
import { qrMatrix, qrPath, reporterUrl } from "@/lib/qr/code";
import { stockOf } from "@/lib/parts";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { isoToLocalInput } from "@/lib/time";
import { saveReading } from "../../lecturas/actions";
import { customizeSchedules, saveService, resetToCategorySchedules } from "../../mantenimiento/actions";
import { saveFuel } from "../../mantenimiento/combustible/actions";
import { closeDowntime, openDowntime } from "../../paros/actions";
import { newQrCode, setRetired } from "../actions";
import { MachineForm } from "../machine-form";

export const metadata: Metadata = { title: "Máquina" };

const TONE = { available: "good", rented: "info", down: "bad", retired: "neutral" } as const;
const CONDITION_TONE = { operational: "good", restricted: "warn", down: "bad" } as const;
const RECENT_EVENTS = 20;
const RECENT_READINGS = 40;
const RECENT_SERVICES = 20;
const RECENT_FUEL = 20;
/** Stops a repair can be linked to: open ones, and those that started within this many days. */
const STOP_DAYS = 60;

export default async function MachinePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const td = await getTranslations("downtime");
  const tr = await getTranslations("readings");
  const tm = await getTranslations("maintenance");
  const tq = await getTranslations("qr.readingKinds");
  const tf = await getTranslations("fuel");
  const tk = await getTranslations("costs");
  const ti = await getTranslations("maintenance.inspection");
  const supabase = await createClient();
  const now = requestTime();
  const year = Number(localDate(now, m.timezone).slice(0, 4));
  const [
    { data: machine },
    { data: categories },
    { data: events },
    { data: readings },
    { data: services },
    dueInputs,
    { data: repairs },
    { data: fuel },
    { data: parts },
    costs,
    { data: machineOrders },
    { data: findings },
    { data: levelParts },
  ] = await timedAll("machine.data", [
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
      .select(
        "id, kind, schedule_id, performed_at, hour_meter, notes, cost_cents, condition, maintenance_schedules(name), part_usages(quantity, unit_cost_cents), downtime_events(started_at, ended_at, reason_code)",
      )
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .order("performed_at", { ascending: false })
      .limit(RECENT_SERVICES),
    // The list above is only the recent rows; service-due math needs the full history.
    loadDueInputs(supabase, m.orgId, now, id),
    // Every repair, for how long each one held.
    supabase.from("maintenance_events").select("id, performed_at, hour_meter").eq("machine_id", id).eq("org_id", m.orgId).eq("kind", "repair"),
    supabase
      .from("fuel_logs")
      .select("id, filled_at, liters, hour_meter, cost_cents, source")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .order("filled_at", { ascending: false })
      .limit(RECENT_FUEL),
    supabase.from("parts").select("id, name, unit, part_stock(on_hand)").eq("org_id", m.orgId).eq("active", true).order("name"),
    m.role === "owner" ? loadCostInputs(supabase, m.orgId, year, m.timezone, id) : Promise.resolve(null),
    // For how long each repair's stop waited on parts.
    supabase.from("part_orders").select("ordered_at, received_at, status").eq("org_id", m.orgId).eq("machine_id", id),
    supabase
      .from("inspection_items")
      .select("id, item, rating, note, maintenance_events!inspection_items_event_fk(id, performed_at)")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .in("rating", ["attention", "failed"])
      .is("resolved_at", null)
      .order("created_at", { ascending: false }),
    // Parts lists of every level; the ones of this machine's ladder are picked below.
    supabase.from("schedule_parts").select("id, schedule_id, part_id, quantity, parts(name, unit)").eq("org_id", m.orgId),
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
  // Shown for editing while any is on (inactive levels stay listed); all off means the category's ladder applies.
  const ownSchedules = dueInputs.schedules.some((s) => s.machineId === id && s.active)
    ? dueInputs.schedules
        .filter((s) => s.machineId === id)
        .map((s) => ({ id: s.id, name: s.name, interval_hours: s.intervalHours, due_soon_hours: s.dueSoonHours, active: s.active }))
    : [];
  const held = repairDurability(
    (repairs ?? []).map((r) => ({ id: r.id, machineId: id, performedAt: Date.parse(r.performed_at), hourMeter: Number(r.hour_meter) })),
    dueInputs.readings,
    now,
  );
  const between = meanBetweenRepairs([...held.values()]);
  const fills = (fuel ?? []).map((f) => ({ id: f.id, machineId: id, filledAt: Date.parse(f.filled_at), liters: Number(f.liters), hourMeter: f.hour_meter === null ? null : Number(f.hour_meter) }));
  const rates = fuelRates(fills, dueInputs.readings);
  const avgRate = averageFuelRate(fills, rates);
  // The average covers the fills shown: from the oldest one, over every fill with a rate.
  const ratedFills = fills.filter((x) => rates.get(x.id)).length;
  const fuelSince = fills.length ? Math.min(...fills.map((x) => x.filledAt)) : null;
  const fuelUnit = fuelSymbol(m.fuelUnit);
  const partOptions = (parts ?? []).map((p) => ({ id: p.id, name: p.name, unit: p.unit, onHand: Number(stockOf(p.part_stock)?.on_hand ?? 0) }));
  const ladderIds = new Set([...forMachine.map((s) => s.id), ...ownSchedules.map((s) => s.id)]);
  const ladderParts = (levelParts ?? []).filter((p) => ladderIds.has(p.schedule_id));
  const lists = ladderParts.map((p) => ({ scheduleId: p.schedule_id, partId: p.part_id, quantity: Number(p.quantity) }));
  // What each level's service changes, with the levels it includes, for the service form.
  const kits = Object.fromEntries(forMachine.map((s) => [s.id, serviceParts(s.id, forMachine, lists)]));
  const stopSince = now - STOP_DAYS * 86_400_000;
  const stops = (events ?? [])
    .filter((e) => e.reason_code !== "maintenance" && (e.ended_at === null || Date.parse(e.started_at) >= stopSince))
    .map((e) => ({
      id: e.id,
      open: e.ended_at === null,
      label: `${td.has(`reasons.${e.reason_code}`) ? td(`reasons.${e.reason_code}`) : e.reason_code} · ${formatDateTime(e.started_at, m.timezone)}${e.ended_at ? "" : ` (${td("ongoing")})`}`,
    }));
  const summary = costs ? yearSummary(costs, year, m.timezone).machines[0] : null;
  const orderSpans = (machineOrders ?? []).map((o) => ({ orderedAt: Date.parse(o.ordered_at), receivedAt: o.received_at ? Date.parse(o.received_at) : null, status: o.status }));
  const stopFor = (stop: { started_at: string; ended_at: string | null; reason_code: string } | null) =>
    stop ? repairDowntime({ startedAt: Date.parse(stop.started_at), endedAt: stop.ended_at ? Date.parse(stop.ended_at) : null, reasonCode: stop.reason_code }, orderSpans, now) : null;
  const partsCost = (usages: { quantity: number; unit_cost_cents: number }[]) => usages.reduce((sum, u) => sum + Math.round(Number(u.quantity) * u.unit_cost_cents), 0);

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
              {d.includes.length > 0 && <p className="text-sm text-muted">{tm("includes", { names: d.includes.join(", ") })}</p>}
              <p className="text-sm">
                {d.remaining <= 0 ? tm("overdueBy", { hours: formatHours(-d.remaining).replace(" h", "") }) : tm("remaining", { hours: formatHours(d.remaining).replace(" h", "") })}
                {d.estimatedDays !== null && ` · ${tm("eta", { days: Math.ceil(d.estimatedDays) })}`}
              </p>
              <p className="text-sm text-muted">{tm("nextDue", { hours: formatHours(d.nextDue).replace(" h", "") })}</p>
            </Card>
          ))}
          {!!findings?.length && (
            <Card className={`mb-2 space-y-1.5 border-l-4 ${findings.some((f) => f.rating === "failed") ? "border-bad" : "border-warn"}`}>
              <p className="font-semibold">
                {ti("openFindings")} · {findings.length}
              </p>
              <ul className="space-y-1 text-sm">
                {findings.map((f) => (
                  <li key={f.id}>
                    <Link href={`/mantenimiento/servicios/${f.maintenance_events?.id}`} className="hover:text-accent">
                      <span className="font-medium">{ti(`items.${f.item}`)}</span>
                      {f.note && ` · ${f.note}`}
                      <span className="text-muted">
                        {" · "}
                        {ti(`ratingNames.${f.rating}`)}
                        {f.maintenance_events && ` · ${formatDate(f.maintenance_events.performed_at, m.timezone)}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Disclosure summary={tm("machineSchedules")} className="mb-2">
            {ownSchedules.length ? (
              <div className="space-y-3">
                <p className="text-sm font-medium">{tm("ownLadder")}</p>
                <ScheduleEditor
                  schedules={ownSchedules}
                  categoryId={null}
                  machineId={machine.id}
                  readOnly={m.role !== "owner"}
                  levelParts={ladderParts}
                  parts={partOptions}
                />
                {m.role === "owner" && <ActionButton action={resetToCategorySchedules.bind(null, machine.id)} label={tm("useCategory")} confirm={tm("useCategoryConfirm")} />}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-medium">{machine.category_id ? tm("categoryLadder") : tm("noLadder")}</p>
                <ScheduleEditor
                  schedules={forMachine.map((s) => ({ id: s.id, name: s.name, interval_hours: s.intervalHours, due_soon_hours: s.dueSoonHours, active: s.active }))}
                  categoryId={null}
                  readOnly
                  levelParts={ladderParts}
                />
                {m.role === "owner" && (
                  <>
                    <p className="text-sm text-muted">{tm("customizeHint")}</p>
                    <ActionButton action={customizeSchedules.bind(null, machine.id)} label={tm("customize")} />
                  </>
                )}
              </div>
            )}
          </Disclosure>
          {!retired && (
            <Disclosure summary={tm("recordAny")} className="mb-2">
              <MaintenanceForm
                action={saveService.bind(null, machine.id)}
                schedules={forMachine.map((s) => ({ id: s.id, name: s.name }))}
                defaultScheduleId={dues[0]?.scheduleId}
                kits={kits}
                parts={partOptions}
                stops={stops}
                defaultAt={nowInput}
                defaultHours={lastHours}
              />
            </Disclosure>
          )}
          {between && (
            <p className="mb-2 text-sm text-muted">
              {tm("betweenRepairs", { hours: between.hours === null ? "—" : formatHours(between.hours), days: Math.round(between.days) })}
            </p>
          )}
          {!services?.length && <p className="text-sm text-muted">{tm("logEmpty")}</p>}
          <ul className="space-y-2">
            {services?.map((s) => {
              const partsCents = partsCost(s.part_usages);
              const d = held.get(s.id);
              const stopped = s.kind === "repair" ? stopFor(s.downtime_events) : null;
              return (
                <li key={s.id}>
                  <RowLink href={`/mantenimiento/servicios/${s.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className="text-base font-semibold">
                          {s.kind === "repair" ? tm("kinds.repair") : (s.maintenance_schedules?.name ?? tm("kinds.service"))} · {formatDateTime(s.performed_at, m.timezone)}
                        </p>
                        <p className="text-muted">
                          {formatHours(Number(s.hour_meter))}
                          {s.cost_cents !== null &&
                            ` · ${partsCents ? tm("costWithParts", { labor: money(s.cost_cents), parts: money(partsCents), total: money(s.cost_cents + partsCents) }) : money(s.cost_cents)}`}
                        </p>
                        {stopped && (
                          <p>
                            {tm(stopped.ongoing ? "stoppedOngoing" : "stopped", { total: formatDuration(stopped.totalMs) })}
                            {stopped.waitingMs > 0 && ` · ${tm("waitingParts", { time: formatDuration(stopped.waitingMs), work: formatDuration(stopped.workMs) })}`}
                          </p>
                        )}
                        {d && (
                          <p className={d.holding ? "text-good" : ""}>
                            {d.holding
                              ? tm("holding", { days: Math.round(d.days), hours: d.hours === null ? "—" : formatHours(d.hours) })
                              : tm("held", { days: Math.round(d.days), hours: d.hours === null ? "—" : formatHours(d.hours) })}
                          </p>
                        )}
                        {s.notes && <p className="truncate">{s.notes}</p>}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge tone={s.kind === "repair" ? "bad" : "info"}>{tm(`kinds.${s.kind}`)}</Badge>
                        {s.condition && <Badge tone={CONDITION_TONE[s.condition]}>{ti(`conditions.${s.condition}`)}</Badge>}
                        {s.cost_cents === null && <Badge tone="warn">{tm("noCost")}</Badge>}
                      </div>
                    </div>
                  </RowLink>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <SectionTitle>{tf("title")}</SectionTitle>
          {!retired && (
            <Disclosure summary={tf("new")} className="mb-2">
              <FuelForm action={saveFuel.bind(null, machine.id)} submitLabel={tf("new")} maxAt={nowInput} unit={m.fuelUnit} values={{ filledAt: nowInput, hourMeter: lastHours }} />
            </Disclosure>
          )}
          {avgRate !== null && (
            <div className="mb-2">
              <p className="text-sm font-medium">{tf("average", { rate: rateIn(avgRate, m.fuelUnit), unit: fuelUnit })}</p>
              {fuelSince !== null && <p className="text-xs text-muted">{tf("averagePeriod", { fills: ratedFills, date: formatDate(new Date(fuelSince).toISOString(), m.timezone) })}</p>}
            </div>
          )}
          {!fuel?.length && <p className="text-sm text-muted">{tf("empty")}</p>}
          <ul className="space-y-2">
            {fuel?.map((f) => {
              const rate = rates.get(f.id);
              return (
                <li key={f.id}>
                  <RowLink href={`/mantenimiento/combustible/${f.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className="text-base font-semibold">
                          {tf("amount_value", { amount: fromLiters(Number(f.liters), m.fuelUnit), unit: fuelUnit })}
                          {f.cost_cents !== null && ` · ${money(f.cost_cents)}`}
                        </p>
                        <p className="text-muted">
                          {formatDateTime(f.filled_at, m.timezone)}
                          {f.hour_meter !== null && ` · ${formatHours(Number(f.hour_meter))}`}
                          {rate ? ` · ${tf("rate", { rate: rateIn(rate, m.fuelUnit), unit: fuelUnit })}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {f.cost_cents === null && <Badge tone="warn">{tm("noCost")}</Badge>}
                        <span className="text-xs font-medium text-muted">{td(`sources.${f.source}`)}</span>
                      </div>
                    </div>
                  </RowLink>
                </li>
              );
            })}
          </ul>
        </section>

        {summary && (
          <section>
            <SectionTitle action={<LinkButton href={`/mantenimiento/costos?anio=${year}`}>{tk("report")}</LinkButton>}>{tk("thisYear", { year })}</SectionTitle>
            <Card className="space-y-1 text-sm">
              <p className="flex justify-between">
                <span>{tk("income")}</span>
                <span className="font-semibold">{money(summary.incomeCents)}</span>
              </p>
              <p className="flex justify-between text-muted">
                <span>{tk("expenseBreakdown", { services: money(summary.serviceCents), repairs: money(summary.repairCents), parts: money(summary.partsCents), fuel: money(summary.fuelCents) })}</span>
              </p>
              <p className="flex justify-between">
                <span>{tk("expense")}</span>
                <span className="font-semibold">{money(summary.expenseCents)}</span>
              </p>
              <p className="flex justify-between border-t border-border pt-1 text-base">
                <span className="font-semibold">{tk("margin")}</span>
                <span className={`font-bold ${summary.marginCents < 0 ? "text-bad" : "text-good"}`}>{money(summary.marginCents)}</span>
              </p>
              {summary.missingCosts > 0 && <p className="text-warn">{tk("missingCosts", { count: summary.missingCosts })}</p>}
            </Card>
          </section>
        )}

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
