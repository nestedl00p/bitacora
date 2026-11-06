"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as core from "@bitacora/actions";
import { type ActionState, dbFailure, failure, formValues, toState } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/mantenimiento");
  revalidatePath("/atencion");
  revalidatePath("/lecturas", "layout");
  revalidatePath("/contratos", "layout");
}

export async function saveReading(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("saveReading", await createClient(), m, { ...formValues(form), machineId });
  if (result.ok) revalidate();
  return toState(result);
}

export async function updateReading(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("updateReading", await createClient(), m, { ...formValues(form), id });
  if (result.ok) revalidate();
  return toState(result);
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
