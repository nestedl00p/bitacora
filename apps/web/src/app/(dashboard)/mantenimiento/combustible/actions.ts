"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { type FuelUnit, toLiters } from "@/lib/fuel";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const SLACK_MS = 60_000;

function revalidate() {
  revalidatePath("/mantenimiento", "layout");
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
}

const FuelInput = z.object({
  filledAt: z.string(),
  /** In the org's fuel unit. */
  amount: z.coerce.number().positive().max(99_999),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9).optional(),
  cost: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

async function fuelRow(form: FormData, tz: string, unit: FuelUnit) {
  const values = formValues(form);
  const parsed = FuelInput.safeParse({ ...values, ...(values.amount ? { amount: values.amount.replace(",", ".") } : {}) });
  if (!parsed.success) return { error: "common.invalid" } as const;
  const at = localInputToIso(parsed.data.filledAt, tz);
  if (!at) return { error: "contracts.badDate" } as const;
  if (Date.parse(at) > Date.now() + SLACK_MS) return { error: "downtime.future" } as const;
  const cost = parsed.data.cost ? parseDollars(parsed.data.cost) : null;
  if (cost === undefined) return { error: "common.invalid" } as const;
  return {
    row: {
      filled_at: at,
      liters: toLiters(parsed.data.amount, unit),
      hour_meter: parsed.data.hourMeter !== undefined ? Math.round(parsed.data.hourMeter * 10) / 10 : null,
      cost_cents: cost,
      notes: parsed.data.notes ?? null,
    },
  } as const;
}

export async function saveFuel(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const r = await fuelRow(form, m.timezone, m.fuelUnit);
  if ("error" in r) return failure(r.error!);
  const supabase = await createClient();
  const { error } = await supabase.from("fuel_logs").insert({ ...r.row, org_id: m.orgId, machine_id: machineId, source: "dashboard" });
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function updateFuel(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const r = await fuelRow(form, m.timezone, m.fuelUnit);
  if ("error" in r) return failure(r.error!);
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_logs").update(r.row).eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

/** Owners only (RLS). */
export async function deleteFuel(id: string, machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_logs").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect(`/flota/${machineId}?seccion=combustible`);
}
