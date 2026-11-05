import { z } from "zod";
import { type ActionResult, type Db, type Member, dbFail, done, fail, hundredths } from "./core";
import { parseDollars } from "./money";
import { wallToIso } from "./time";

export const SavePartInput = z.object({
  /** Absent for a new part. */
  id: z.uuid().optional(),
  name: z.string().min(1).max(120),
  partNumber: z.string().max(80).optional(),
  unit: z.string().min(1).max(20),
  minStock: z.coerce.number().nonnegative().max(100_000).optional(),
  notes: z.string().max(1000).optional(),
  /** Only read when editing. */
  active: z.boolean().optional(),
});

export async function savePart(db: Db, m: Member, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = SavePartInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { id } = parsed.data;
  const row = {
    name: parsed.data.name,
    part_number: parsed.data.partNumber ?? null,
    unit: parsed.data.unit,
    min_stock: parsed.data.minStock ?? 0,
    notes: parsed.data.notes ?? null,
    ...(id ? { active: parsed.data.active === true } : {}),
  };
  const { data, error } = id
    ? await db.from("parts").update(row).eq("id", id).eq("org_id", m.orgId).select("id")
    : await db.from("parts").insert({ ...row, org_id: m.orgId }).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return { ok: true, id: data[0]!.id };
}

export const AddCrossRefInput = z.object({
  partId: z.uuid(),
  brand: z.string().min(1).max(40),
  number: z.string().min(1).max(80),
});

/** The same part from another maker: the OEM's number, Donaldson, Fleetguard… */
export async function addCrossRef(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = AddCrossRefInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { partId, brand, number } = parsed.data;
  const { error } = await db.from("part_cross_refs").insert({ org_id: m.orgId, part_id: partId, brand, number });
  if (error) return error.code === "23505" ? fail("parts.crossRefTaken") : dbFail(error);
  return done;
}

export const IdInput = z.object({ id: z.uuid() });

export async function removeCrossRef(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = IdInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { data, error } = await db.from("part_cross_refs").delete().eq("id", parsed.data.id).eq("org_id", m.orgId).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}

export const OrderInput = z.object({
  supplier: z.string().max(120).optional(),
  reference: z.string().max(80).optional(),
  machineId: z.uuid().optional(),
  expectedOn: z.iso.date().optional(),
  notes: z.string().max(1000).optional(),
});

export const UpdateOrderInput = OrderInput.extend({ id: z.uuid() });

function orderRow(data: z.infer<typeof OrderInput>) {
  return {
    supplier: data.supplier ?? null,
    reference: data.reference ?? null,
    machine_id: data.machineId ?? null,
    expected_on: data.expectedOn ?? null,
    notes: data.notes ?? null,
  };
}

/** A pending order, to add its parts to. */
export async function createOrder(db: Db, m: Member, input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = OrderInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { data, error } = await db
    .from("part_orders")
    .insert({ ...orderRow(parsed.data), org_id: m.orgId })
    .select("id")
    .single();
  if (error) return dbFail(error);
  return { ok: true, id: data.id };
}

export async function updateOrder(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = UpdateOrderInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { data, error } = await db
    .from("part_orders")
    .update(orderRow(parsed.data))
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}

export const AddOrderLineInput = z.object({
  orderId: z.uuid(),
  partId: z.uuid(),
  quantity: z.coerce.number().positive().max(100_000),
  unitCost: z.string(),
});

export async function addOrderLine(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = AddOrderLineInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const cost = parseDollars(parsed.data.unitCost);
  if (cost === null || cost === undefined) return fail("maintenance.unitCostRequired");
  const { error } = await db.from("part_order_lines").insert({
    org_id: m.orgId,
    order_id: parsed.data.orderId,
    part_id: parsed.data.partId,
    quantity: hundredths(parsed.data.quantity),
    unit_cost_cents: cost,
  });
  if (error) return dbFail(error);
  return done;
}

export async function removeOrderLine(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = IdInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { data, error } = await db.from("part_order_lines").delete().eq("id", parsed.data.id).eq("org_id", m.orgId).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}

export const ReceiveOrderInput = z.object({ id: z.uuid(), receivedOn: z.unknown() });

/** The parts go into stock on the day they arrived. */
export async function receiveOrder(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = ReceiveOrderInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const on = z.iso.date().safeParse(parsed.data.receivedOn);
  if (!on.success) return fail("contracts.badDate");
  const { error } = await db.rpc("receive_part_order", { p_order: parsed.data.id, p_received_at: wallToIso(on.data, "12:00", m.timezone) });
  if (error) return dbFail(error);
  return done;
}

export async function cancelOrder(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = IdInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const { data, error } = await db
    .from("part_orders")
    .update({ status: "cancelled" })
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .eq("status", "ordered")
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}
