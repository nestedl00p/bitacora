"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import * as core from "@bitacora/actions";
import { INSPECTION_ITEMS, INSPECTION_RATINGS } from "@bitacora/maintenance";
import { type ActionState, dbFailure, failure, formValues, toState } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
  revalidatePath("/mantenimiento", "layout");
}

/** The repeated partId / partQty rows of the form; null when they don't pair up. */
function partsUsed(form: FormData): { partId: string; quantity: number }[] | null {
  const ids = form.getAll("partId").map(String);
  const qtys = form.getAll("partQty").map((q) => Number(String(q).replace(",", ".")));
  if (ids.length !== qtys.length) return null;
  return ids.map((partId, i) => ({ partId, quantity: qtys[i]! }));
}

/** The checklist's insp_<item> / inspNote_<item> fields; items left unchecked are skipped. */
function inspectionEntries(form: FormData) {
  return INSPECTION_ITEMS.flatMap((item) => {
    const rating = form.get(`insp_${item}`);
    if (!(INSPECTION_RATINGS as readonly unknown[]).includes(rating)) return [];
    return [{ item, rating, note: String(form.get(`inspNote_${item}`) ?? "") }];
  });
}

export async function saveService(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parts = partsUsed(form);
  if (!parts) return failure("common.invalid");
  const { closeStop, ...values } = formValues(form);
  const result = await core.run("saveService", await createClient(), m, {
    ...values,
    machineId,
    closeStop: closeStop === "on",
    condition: form.get("condition"),
    parts,
    inspection: inspectionEntries(form),
  });
  if (result.ok) revalidate();
  return toState(result);
}

/** Edits a recorded service or repair: date, hour meter, cost and notes. Parts stay as recorded. */
export async function updateMaintenance(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("updateMaintenance", await createClient(), m, { ...formValues(form), id });
  if (result.ok) revalidate();
  return toState(result);
}

/** Closes an inspection finding by hand, with what was done. Any member; the database records who. */
export async function resolveFinding(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("resolveFinding", await createClient(), m, { ...formValues(form), id });
  if (result.ok) revalidate();
  return toState(result);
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
