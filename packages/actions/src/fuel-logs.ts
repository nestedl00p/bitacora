import { z } from "zod";
import { type ActionResult, type Db, type Member, dbFail, done, fail, tenths } from "./core";
import { toLiters } from "./fuel";
import { parseDollars } from "./money";
import { isFuture, localInputToIso } from "./time";

export const FuelInput = z.object({
  filledAt: z.string(),
  /** In the org's fuel unit; a decimal comma is accepted. */
  amount: z.preprocess((v) => (typeof v === "string" ? v.replace(",", ".") : v), z.coerce.number().positive().max(99_999)),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9).optional(),
  cost: z.string().optional(),
  notes: z.string().max(1000).optional(),
});

export const SaveFuelInput = FuelInput.extend({ machineId: z.uuid() });
export const UpdateFuelInput = FuelInput.extend({ id: z.uuid() });

function fuelRow(data: z.infer<typeof FuelInput>, m: Member) {
  const at = localInputToIso(data.filledAt, m.timezone);
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");
  const cost = data.cost ? parseDollars(data.cost) : null;
  if (cost === undefined) return fail("common.invalid");
  return {
    filled_at: at,
    liters: toLiters(data.amount, m.fuelUnit),
    hour_meter: data.hourMeter !== undefined ? tenths(data.hourMeter) : null,
    cost_cents: cost,
    notes: data.notes ?? null,
  };
}

export async function saveFuel(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = SaveFuelInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const row = fuelRow(parsed.data, m);
  if ("ok" in row) return row;
  const { error } = await db.from("fuel_logs").insert({ ...row, org_id: m.orgId, machine_id: parsed.data.machineId, source: "dashboard" });
  if (error) return dbFail(error);
  return done;
}

export async function updateFuel(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = UpdateFuelInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const row = fuelRow(parsed.data, m);
  if ("ok" in row) return row;
  const { data, error } = await db.from("fuel_logs").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}
