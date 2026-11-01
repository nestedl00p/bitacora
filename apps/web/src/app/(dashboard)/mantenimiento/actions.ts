"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import {
  INSPECTION_ITEMS,
  INSPECTION_RATINGS,
  MACHINE_CONDITIONS,
  inspectionProblem,
  isFinding,
  type InspectionEntry,
  type InspectionRating,
} from "@bitacora/maintenance";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const SLACK_MS = 60_000;

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
  revalidatePath("/mantenimiento", "layout");
}

const ServiceInput = z.object({
  kind: z.enum(["service", "repair"]),
  scheduleId: z.uuid().optional(),
  downtimeId: z.uuid().optional(),
  closeStop: z.string().optional(),
  performedAt: z.string(),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  notes: z.string().max(1000).optional(),
  cost: z.string(),
  downFrom: z.string().optional(),
  downTo: z.string().optional(),
});

const PartsInput = z
  .array(z.object({ part_id: z.uuid(), quantity: z.number().positive().max(100_000) }))
  .max(50);

/** The repeated partId / partQty rows of the form, merged by part. */
function partsUsed(form: FormData): { part_id: string; quantity: number }[] | null {
  const ids = form.getAll("partId").map(String);
  const qtys = form.getAll("partQty").map((q) => Number(String(q).replace(",", ".")));
  if (ids.length !== qtys.length) return null;
  const merged = new Map<string, number>();
  ids.forEach((id, i) => merged.set(id, (merged.get(id) ?? 0) + qtys[i]!));
  const parsed = PartsInput.safeParse([...merged].map(([part_id, quantity]) => ({ part_id, quantity: Math.round(quantity * 100) / 100 })));
  return parsed.success ? parsed.data : null;
}

/** The checklist's insp_<item> / inspNote_<item> fields; items left unchecked are skipped. */
function inspectionEntries(form: FormData): InspectionEntry[] {
  return INSPECTION_ITEMS.flatMap((item) => {
    const rating = form.get(`insp_${item}`);
    if (!(INSPECTION_RATINGS as readonly unknown[]).includes(rating)) return [];
    const note = String(form.get(`inspNote_${item}`) ?? "").trim().slice(0, 1000);
    return [{ item, rating: rating as InspectionRating, note: isFinding(rating as InspectionRating) && note ? note : null }];
  });
}

export async function saveService(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ServiceInput.safeParse(formValues(form));
  if (!parsed.success) return failure(parsed.error.issues.some((i) => i.path[0] === "cost") ? "maintenance.costRequired" : "common.invalid");
  const { kind } = parsed.data;
  if (kind === "service" && !parsed.data.scheduleId) return failure("common.invalid");
  const at = localInputToIso(parsed.data.performedAt, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");
  // Required: type 0 when there was no labor or other cost.
  const cost = parseDollars(parsed.data.cost);
  if (cost === null) return failure("maintenance.costRequired");
  if (cost === undefined) return failure("common.invalid");
  const parts = partsUsed(form);
  if (!parts) return failure("common.invalid");
  const condition = z.enum(MACHINE_CONDITIONS).safeParse(form.get("condition"));
  if (!condition.success) return failure("maintenance.inspection.conditionRequired");
  const inspection = inspectionEntries(form);
  const problem = inspectionProblem(inspection);
  if (problem === "note_required") return failure("maintenance.inspection.noteRequired");
  if (problem) return failure("common.invalid");

  let down: { from: string; to: string } | null = null;
  if (kind === "service" && (parsed.data.downFrom || parsed.data.downTo)) {
    const from = parsed.data.downFrom ? localInputToIso(parsed.data.downFrom, m.timezone) : null;
    const to = parsed.data.downTo ? localInputToIso(parsed.data.downTo, m.timezone) : null;
    if (!from || !to) return failure("contracts.badDate");
    if (Date.parse(to) > Date.now() + SLACK_MS) return failure("downtime.future");
    if (Date.parse(to) <= Date.parse(from)) return failure("downtime.endBeforeStart");
    down = { from, to };
  }

  // One transaction: the service or repair, its parts and its downtime are saved together or not at all.
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_service", {
    p_org: m.orgId,
    p_machine: machineId,
    p_kind: kind,
    // The generated type has no null for it, but a repair sends SQL null: it resets no schedule.
    p_schedule: kind === "service" ? parsed.data.scheduleId! : (null as unknown as string),
    p_performed_at: at,
    p_hour_meter: Math.round(parsed.data.hourMeter * 10) / 10,
    p_cost_cents: cost,
    p_parts: parts,
    p_condition: condition.data,
    p_inspection: inspection.map(({ item, rating, note }) => ({ item, rating, note: note ?? null })),
    ...(parsed.data.notes ? { p_notes: parsed.data.notes } : {}),
    ...(down ? { p_down_from: down.from, p_down_to: down.to } : {}),
    ...(kind === "repair" && parsed.data.downtimeId
      ? { p_downtime: parsed.data.downtimeId, p_close_downtime: parsed.data.closeStop === "on" }
      : {}),
  });
  if (error) return dbFailure(error);

  revalidate();
  return { ok: true };
}

const EventInput = z.object({
  performedAt: z.string(),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  notes: z.string().max(1000).optional(),
  cost: z.string(),
});

/** Edits a recorded service or repair: date, hour meter, cost and notes. Parts stay as recorded. */
export async function updateMaintenance(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = EventInput.safeParse(formValues(form));
  if (!parsed.success) return failure(parsed.error.issues.some((i) => i.path[0] === "cost") ? "maintenance.costRequired" : "common.invalid");
  const at = localInputToIso(parsed.data.performedAt, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");
  const cost = parseDollars(parsed.data.cost);
  if (cost === null) return failure("maintenance.costRequired");
  if (cost === undefined) return failure("common.invalid");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("maintenance_events")
    .update({ performed_at: at, hour_meter: Math.round(parsed.data.hourMeter * 10) / 10, cost_cents: cost, notes: parsed.data.notes ?? null })
    .eq("id", id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

/** Closes an inspection finding by hand, with what was done. Any member; the database records who. */
export async function resolveFinding(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const note = String(form.get("resolutionNote") ?? "").trim().slice(0, 1000);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("inspection_items")
    .update({ resolved_at: new Date().toISOString(), resolution_note: note || null })
    .eq("id", id)
    .eq("org_id", m.orgId)
    .in("rating", ["attention", "failed"])
    .is("resolved_at", null)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("maintenance.inspection.alreadyResolved");
  revalidate();
  return { ok: true };
}

/** Owners only (RLS). The parts it used go back into stock. */
export async function deleteMaintenance(id: string, machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("maintenance_events").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect(`/flota/${machineId}?seccion=mantenimiento`);
}

const ScheduleInput = z.object({
  id: z.uuid().optional(),
  name: z.string().min(1).max(80),
  intervalHours: z.coerce.number().positive().max(100_000),
  dueSoonHours: z.coerce.number().nonnegative().max(10_000),
  machineId: z.uuid().optional(),
  active: z.string().optional(),
});

export async function saveSchedule(categoryId: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = ScheduleInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  if (!parsed.data.machineId && !categoryId) return failure("common.invalid");

  const row = {
    name: parsed.data.name,
    interval_hours: parsed.data.intervalHours,
    due_soon_hours: parsed.data.dueSoonHours,
    active: parsed.data.active === "on" || parsed.data.active === "true" || parsed.data.id === undefined,
    category_id: parsed.data.machineId ? null : categoryId,
    machine_id: parsed.data.machineId ?? null,
  };

  const supabase = await createClient();
  const { data, error } = parsed.data.id
    ? await supabase.from("maintenance_schedules").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id")
    : await supabase.from("maintenance_schedules").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

const LevelPartInput = z.object({
  partId: z.uuid(),
  quantity: z.coerce.number().positive().max(100_000),
});

/** Adds a part to a level's list, or changes its quantity when it's already there. Owners only (RLS). */
export async function saveLevelPart(scheduleId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const parsed = LevelPartInput.safeParse({ partId: form.get("partId"), quantity: String(form.get("quantity") ?? "").replace(",", ".") });
  if (!parsed.success) return failure("common.invalid");
  const supabase = await createClient();
  const { error } = await supabase
    .from("schedule_parts")
    .upsert(
      { org_id: m.orgId, schedule_id: scheduleId, part_id: parsed.data.partId, quantity: Math.round(parsed.data.quantity * 100) / 100 },
      { onConflict: "schedule_id,part_id" },
    );
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function removeLevelPart(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("schedule_parts").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

/**
 * Gives a machine a ladder of its own, starting from its category's levels and their parts lists
 * (for a different top level, or other parts). Owners only (RLS). Services already recorded keep counting: the due math matches
 * them by interval.
 */
export async function customizeSchedules(machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data: machine } = await supabase.from("machines").select("category_id").eq("id", machineId).eq("org_id", m.orgId).maybeSingle();
  if (!machine) return failure("errors.forbidden");
  const { data: own } = await supabase.from("maintenance_schedules").select("id").eq("org_id", m.orgId).eq("machine_id", machineId);
  if (own?.length) {
    // Turning a customised ladder back on: reactivate it rather than copying again.
    const { error } = await supabase.from("maintenance_schedules").update({ active: true }).eq("org_id", m.orgId).eq("machine_id", machineId);
    if (error) return dbFailure(error);
  } else {
    const { data: base } = machine.category_id
      ? await supabase
          .from("maintenance_schedules")
          .select("name, interval_hours, due_soon_hours, schedule_parts(part_id, quantity)")
          .eq("org_id", m.orgId)
          .eq("category_id", machine.category_id)
          .eq("active", true)
      : { data: [] };
    const levels = base?.length ? base : [{ name: "Servicio 250 h", interval_hours: 250, due_soon_hours: 25, schedule_parts: [] }];
    const { data: created, error } = await supabase
      .from("maintenance_schedules")
      .insert(levels.map(({ name, interval_hours, due_soon_hours }) => ({ name, interval_hours, due_soon_hours, org_id: m.orgId, machine_id: machineId })))
      .select("id, name, interval_hours");
    if (error) return dbFailure(error);
    // Each level keeps its parts list, to change for this machine.
    const parts = created.flatMap((c) => {
      const from = levels.find((l) => l.name === c.name && Number(l.interval_hours) === Number(c.interval_hours));
      return (from?.schedule_parts ?? []).map((p) => ({ org_id: m.orgId, schedule_id: c.id, part_id: p.part_id, quantity: p.quantity }));
    });
    if (parts.length) {
      const { error: partsError } = await supabase.from("schedule_parts").insert(parts);
      if (partsError) return dbFailure(partsError);
    }
  }
  revalidate();
  return { ok: true };
}

/** Back to the category's ladder: the machine's own schedules are turned off (their history stays). */
export async function resetToCategorySchedules(machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { error } = await supabase.from("maintenance_schedules").update({ active: false }).eq("org_id", m.orgId).eq("machine_id", machineId);
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}
