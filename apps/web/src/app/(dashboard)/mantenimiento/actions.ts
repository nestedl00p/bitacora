"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const SLACK_MS = 60_000;

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/mantenimiento");
  revalidatePath("/atencion");
}

const ServiceInput = z.object({
  scheduleId: z.uuid(),
  performedAt: z.string(),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  notes: z.string().max(1000).optional(),
  cost: z.string().optional(),
  downFrom: z.string().optional(),
  downTo: z.string().optional(),
});

export async function saveService(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ServiceInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const at = localInputToIso(parsed.data.performedAt, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");
  const cost = parsed.data.cost ? parseDollars(parsed.data.cost) : null;
  if (cost === undefined) return failure("common.invalid");

  let down: { from: string; to: string } | null = null;
  if (parsed.data.downFrom || parsed.data.downTo) {
    const from = parsed.data.downFrom ? localInputToIso(parsed.data.downFrom, m.timezone) : null;
    const to = parsed.data.downTo ? localInputToIso(parsed.data.downTo, m.timezone) : null;
    if (!from || !to) return failure("contracts.badDate");
    if (Date.parse(to) > Date.now() + SLACK_MS) return failure("downtime.future");
    if (Date.parse(to) <= Date.parse(from)) return failure("downtime.endBeforeStart");
    down = { from, to };
  }

  // One transaction: the service and its downtime are saved together or not at all.
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_service", {
    p_org: m.orgId,
    p_machine: machineId,
    p_schedule: parsed.data.scheduleId,
    p_performed_at: at,
    p_hour_meter: Math.round(parsed.data.hourMeter * 10) / 10,
    ...(parsed.data.notes ? { p_notes: parsed.data.notes } : {}),
    ...(cost !== null ? { p_cost_cents: cost } : {}),
    ...(down ? { p_down_from: down.from, p_down_to: down.to } : {}),
  });
  if (error) return dbFailure(error);

  revalidate();
  return { ok: true };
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
