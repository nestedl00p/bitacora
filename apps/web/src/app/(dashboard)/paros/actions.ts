"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as core from "@bitacora/actions";
import { type ActionState, dbFailure, failure, formValues, toState } from "@/lib/action";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

// Downtime from the dashboard; the rules are in @bitacora/actions and the database.

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
  revalidatePath("/contratos", "layout");
  revalidatePath("/paros", "layout");
}

export async function openDowntime(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("openDowntime", await createClient(), m, { ...formValues(form), machineId });
  if (result.ok) revalidate();
  return toState(result);
}

export async function closeDowntime(eventId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("closeDowntime", await createClient(), m, { ...formValues(form), id: eventId });
  if (result.ok) revalidate();
  return toState(result);
}

export async function updateDowntime(eventId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.run("updateDowntime", await createClient(), m, { ...formValues(form), id: eventId });
  if (result.ok) revalidate();
  return toState(result);
}

export async function deleteDowntime(eventId: string, machineId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("downtime_events").delete().eq("id", eventId).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect(`/flota/${machineId}?seccion=paros`);
}
