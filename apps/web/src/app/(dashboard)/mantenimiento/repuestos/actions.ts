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

/** Runs a shared action as the signed-in member, and refreshes the pages when it worked. */
async function run(action: core.ActionDef["run"], input: unknown): Promise<ActionState> {
  const m = await requireMembership();
  const result = await action(await createClient(), m, input);
  if (result.ok) revalidate();
  return toState(result);
}

export async function savePart(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const { active, ...values } = formValues(form);
  return run(core.savePart, { ...values, ...(id ? { id, active: active === "on" } : {}) });
}

/** The same part from another maker: the OEM's number, Donaldson, Fleetguard… */
export async function addCrossRef(partId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return run(core.addCrossRef, { ...formValues(form), partId });
}

export async function removeCrossRef(id: string): Promise<ActionState> {
  return run(core.removeCrossRef, { id });
}

/** Creates a pending order and opens it, to add its parts. */
export async function createOrder(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const result = await core.createOrder(await createClient(), m, formValues(form));
  if (!result.ok) return toState(result);
  revalidate();
  redirect(`/mantenimiento/pedidos/${result.id}`);
}

export async function updateOrder(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  return run(core.updateOrder, { ...formValues(form), id });
}

export async function addOrderLine(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return run(core.addOrderLine, { ...formValues(form), orderId });
}

export async function removeOrderLine(lineId: string): Promise<ActionState> {
  return run(core.removeOrderLine, { id: lineId });
}

/** The parts go into stock on the day they arrived. */
export async function receiveOrder(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  return run(core.receiveOrder, { id: orderId, receivedOn: form.get("receivedOn") });
}

export async function cancelOrder(orderId: string): Promise<ActionState> {
  return run(core.cancelOrder, { id: orderId });
}

/** Owners only (RLS); a received order can't be deleted. */
export async function deleteOrder(orderId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  const supabase = await createClient();
  const { data, error } = await supabase.from("part_orders").delete().eq("id", orderId).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  redirect("/mantenimiento/repuestos");
}
