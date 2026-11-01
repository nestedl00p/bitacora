import { getTranslations } from "next-intl/server";
import { dueForMachine, schedulesForMachine, serviceParts } from "@bitacora/maintenance";
import { ActionButton } from "@/components/action-button";
import { MaintenanceForm } from "@/components/maintenance-form";
import { ScheduleEditor } from "@/components/schedule-editor";
import { Disclosure } from "@/components/ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { stockOf } from "@/lib/parts";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { timedAll } from "@/lib/timing";
import { customizeSchedules, resetToCategorySchedules, saveService } from "../../mantenimiento/actions";
import { dueInputsFor, loadServices, machineHref, openFindings, PAGE, type TabProps } from "./data";
import { DueCard, FindingsCard, ServiceRow, ShowMore } from "./rows";

/** Stops a repair can be linked to: open ones, and those that started within this many days. */
const STOP_DAYS = 60;

export async function MaintenanceTab({ machine, m, now, limit, adding }: TabProps) {
  const tm = await getTranslations("maintenance");
  const td = await getTranslations("downtime");
  const supabase = await createClient();
  const retired = machine.status === "retired";
  const stopSince = new Date(now - STOP_DAYS * 86_400_000).toISOString();
  const [dueInputs, findings, services, { data: stopEvents }, { data: lastReading }, { data: parts }, { data: levelParts }] = await timedAll("machine.mantenimiento", [
    dueInputsFor(m.orgId, machine.id, now),
    openFindings(m.orgId, machine.id),
    loadServices(m.orgId, machine.id, limit, now),
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code")
      .eq("machine_id", machine.id)
      .eq("org_id", m.orgId)
      .neq("reason_code", "maintenance")
      .or(`ended_at.is.null,started_at.gte.${stopSince}`)
      .order("started_at", { ascending: false }),
    supabase.from("usage_readings").select("hour_meter").eq("machine_id", machine.id).eq("org_id", m.orgId).order("read_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("parts").select("id, name, unit, part_stock(on_hand)").eq("org_id", m.orgId).eq("active", true).order("name"),
    // Parts lists of every level; the ones of this machine's ladder are picked below.
    supabase.from("schedule_parts").select("id, schedule_id, part_id, quantity, parts(name, unit)").eq("org_id", m.orgId),
  ]);
  const id = machine.id;
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const lastHours = lastReading ? String(Number(lastReading.hour_meter)) : "";
  const dues = dueForMachine({ id, categoryId: machine.category_id }, dueInputs.schedules, dueInputs.services, dueInputs.readings, now);
  const forMachine = schedulesForMachine({ id, categoryId: machine.category_id }, dueInputs.schedules);
  // Shown for editing while any is on (inactive levels stay listed); all off means the category's ladder applies.
  const ownSchedules = dueInputs.schedules.some((s) => s.machineId === id && s.active)
    ? dueInputs.schedules
        .filter((s) => s.machineId === id)
        .map((s) => ({ id: s.id, name: s.name, interval_hours: s.intervalHours, due_soon_hours: s.dueSoonHours, active: s.active }))
    : [];
  const partOptions = (parts ?? []).map((p) => ({ id: p.id, name: p.name, unit: p.unit, onHand: Number(stockOf(p.part_stock)?.on_hand ?? 0) }));
  const ladderIds = new Set([...forMachine.map((s) => s.id), ...ownSchedules.map((s) => s.id)]);
  const ladderParts = (levelParts ?? []).filter((p) => ladderIds.has(p.schedule_id));
  const lists = ladderParts.map((p) => ({ scheduleId: p.schedule_id, partId: p.part_id, quantity: Number(p.quantity) }));
  // What each level's service changes, with the levels it includes, for the service form.
  const kits = Object.fromEntries(forMachine.map((s) => [s.id, serviceParts(s.id, forMachine, lists)]));
  const stops = (stopEvents ?? []).map((e) => ({
    id: e.id,
    open: e.ended_at === null,
    label: `${td.has(`reasons.${e.reason_code}`) ? td(`reasons.${e.reason_code}`) : e.reason_code} · ${formatDateTime(e.started_at, m.timezone)}${e.ended_at ? "" : ` (${td("ongoing")})`}`,
  }));
  const between = services.between;

  return (
    <section className="space-y-2">
      {dues.map((d) => (
        <DueCard key={d.scheduleId} due={d} />
      ))}
      <FindingsCard findings={findings} timezone={m.timezone} />
      <Disclosure summary={tm("machineSchedules")}>
        {ownSchedules.length ? (
          <div className="space-y-3">
            <p className="text-sm font-medium">{tm("ownLadder")}</p>
            <ScheduleEditor schedules={ownSchedules} categoryId={null} machineId={id} readOnly={m.role !== "owner"} levelParts={ladderParts} parts={partOptions} />
            {m.role === "owner" && <ActionButton action={resetToCategorySchedules.bind(null, id)} label={tm("useCategory")} confirm={tm("useCategoryConfirm")} />}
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
                <ActionButton action={customizeSchedules.bind(null, id)} label={tm("customize")} />
              </>
            )}
          </div>
        )}
      </Disclosure>
      {!retired && (
        <Disclosure summary={tm("recordAny")} open={adding}>
          <MaintenanceForm
            action={saveService.bind(null, id)}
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
        <p className="pt-2 text-sm text-muted">{tm("betweenRepairs", { hours: between.hours === null ? "—" : formatHours(between.hours), days: Math.round(between.days) })}</p>
      )}
      {!services.rows.length && <p className="text-sm text-muted">{tm("logEmpty")}</p>}
      <ul className="space-y-2">
        {services.rows.map((s) => (
          <li key={s.id}>
            <ServiceRow service={s} timezone={m.timezone} />
          </li>
        ))}
      </ul>
      {services.more && <ShowMore href={machineHref(id, "mantenimiento", { n: limit + PAGE })} />}
    </section>
  );
}
