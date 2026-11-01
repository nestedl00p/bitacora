"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { READING_KINDS } from "@/lib/qr/types";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { localInputToIso } from "@/lib/time";

const SLACK_MS = 60_000;

const ReadingInput = z.object({
  kind: z.enum(READING_KINDS),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  at: z.string(),
  notes: z.string().max(1000).optional(),
});

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/mantenimiento");
  revalidatePath("/atencion");
  revalidatePath("/lecturas", "layout");
  revalidatePath("/contratos", "layout");
}

export async function saveReading(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ReadingInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const at = localInputToIso(parsed.data.at, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");

  const supabase = await createClient();
  const { error } = await supabase.from("usage_readings").insert({
    org_id: m.orgId,
    machine_id: machineId,
    kind: parsed.data.kind,
    hour_meter: Math.round(parsed.data.hourMeter * 10) / 10,
    read_at: at,
    notes: parsed.data.notes ?? null,
    source: "dashboard",
  });
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function updateReading(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ReadingInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const at = localInputToIso(parsed.data.at, m.timezone);
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("usage_readings")
    .update({
      kind: parsed.data.kind,
      hour_meter: Math.round(parsed.data.hourMeter * 10) / 10,
      read_at: at,
      notes: parsed.data.notes ?? null,
    })
    .eq("id", id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

export async function reviewReading(id: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("usage_readings")
    .update({ reviewed_at: new Date().toISOString() })
    .eq("id", id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

export async function deleteReading(id: string, machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("usage_readings").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect(`/flota/${machineId}?seccion=lecturas`);
}
