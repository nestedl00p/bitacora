"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as core from "@bitacora/actions";
import { type ActionState, dbFailure, failure, formValues, toState } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

function revalidate() {
  revalidatePath("/mantenimiento", "layout");
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
}

export async function saveFuel(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("saveFuel", await createClient(), m, { ...formValues(form), machineId });
  if (result.ok) revalidate();
  return toState(result);
}

export async function updateFuel(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("updateFuel", await createClient(), m, { ...formValues(form), id });
  if (result.ok) revalidate();
  return toState(result);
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
