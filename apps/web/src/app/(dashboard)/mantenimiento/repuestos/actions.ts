"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { wallToIso } from "@/lib/time";

function revalidate() {
  revalidatePath("/mantenimiento", "layout");
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
}

const PartInput = z.object({
  name: z.string().min(1).max(120),
  partNumber: z.string().max(80).optional(),
  unit: z.string().min(1).max(20),
  minStock: z.coerce.number().nonnegative().max(100_000).optional(),
  notes: z.string().max(1000).optional(),
  active: z.string().optional(),
});

export async function savePart(id: string | null, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = PartInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const row = {
    name: parsed.data.name,
    part_number: parsed.data.partNumber ?? null,
    unit: parsed.data.unit,
    min_stock: parsed.data.minStock ?? 0,
    notes: parsed.data.notes ?? null,
    ...(id ? { active: parsed.data.active === "on" } : {}),
  };
  const supabase = await createClient();
  const { data, error } = id
    ? await supabase.from("parts").update(row).eq("id", id).eq("org_id", m.orgId).select("id")
    : await supabase.from("parts").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

const CrossRefInput = z.object({
  brand: z.string().min(1).max(40),
  number: z.string().min(1).max(80),
});

/** The same part from another maker: the OEM's number, Donaldson, Fleetguard… */
export async function addCrossRef(partId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = CrossRefInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const supabase = await createClient();
  const { error } = await supabase.from("part_cross_refs").insert({ org_id: m.orgId, part_id: partId, brand: parsed.data.brand, number: parsed.data.number });
  if (error) return error.code === "23505" ? failure("parts.crossRefTaken") : dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function removeCrossRef(id: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("part_cross_refs").delete().eq("id", id).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

const OrderInput = z.object({
  supplier: z.string().max(120).optional(),
  reference: z.string().max(80).optional(),
  machineId: z.uuid().optional(),
  expectedOn: z.iso.date().optional(),
  notes: z.string().max(1000).optional(),
});

/** Creates a pending order and opens it, to add its parts. */
export async function createOrder(_: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = OrderInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("part_orders")
    .insert({
      org_id: m.orgId,
      supplier: parsed.data.supplier ?? null,
      reference: parsed.data.reference ?? null,
      machine_id: parsed.data.machineId ?? null,
      expected_on: parsed.data.expectedOn ?? null,
      notes: parsed.data.notes ?? null,
    })
    .select("id")
    .single();
  if (error) return dbFailure(error);
  revalidate();
  redirect(`/mantenimiento/pedidos/${data.id}`);
}

export async function updateOrder(id: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = OrderInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("part_orders")
    .update({
      supplier: parsed.data.supplier ?? null,
      reference: parsed.data.reference ?? null,
      machine_id: parsed.data.machineId ?? null,
      expected_on: parsed.data.expectedOn ?? null,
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

const LineInput = z.object({
  partId: z.uuid(),
  quantity: z.coerce.number().positive().max(100_000),
  unitCost: z.string(),
});

export async function addOrderLine(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = LineInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const cost = parseDollars(parsed.data.unitCost);
  if (cost === null || cost === undefined) return failure("maintenance.unitCostRequired");
  const supabase = await createClient();
  const { error } = await supabase.from("part_order_lines").insert({
    org_id: m.orgId,
    order_id: orderId,
    part_id: parsed.data.partId,
    quantity: Math.round(parsed.data.quantity * 100) / 100,
    unit_cost_cents: cost,
  });
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function removeOrderLine(lineId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("part_order_lines").delete().eq("id", lineId).eq("org_id", m.orgId).select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
}

/** The parts go into stock on the day they arrived. */
export async function receiveOrder(orderId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const on = z.iso.date().safeParse(form.get("receivedOn"));
  if (!on.success) return failure("contracts.badDate");
  const supabase = await createClient();
  const { error } = await supabase.rpc("receive_part_order", { p_order: orderId, p_received_at: wallToIso(on.data, "12:00", m.timezone) });
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function cancelOrder(orderId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("part_orders")
    .update({ status: "cancelled" })
    .eq("id", orderId)
    .eq("org_id", m.orgId)
    .eq("status", "ordered")
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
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
