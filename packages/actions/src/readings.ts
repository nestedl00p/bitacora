import { z } from "zod";
import { type ActionResult, type Db, type Member, dbFail, done, fail, tenths } from "./core";
import { isFuture, localInputToIso } from "./time";

export const READING_KINDS = ["shift_start", "shift_end", "manual", "meter_reset"] as const;

export const ReadingInput = z.object({
  kind: z.enum(READING_KINDS),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  /** Local time in the org's time zone, as a datetime-local input gives it. */
  at: z.string(),
  notes: z.string().max(1000).optional(),
});

export const SaveReadingInput = ReadingInput.extend({ machineId: z.uuid() });
export const UpdateReadingInput = ReadingInput.extend({ id: z.uuid() });

function readingRow(data: z.infer<typeof ReadingInput>, tz: string) {
  const at = localInputToIso(data.at, tz);
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");
  return { kind: data.kind, hour_meter: tenths(data.hourMeter), read_at: at, notes: data.notes ?? null };
}

export async function saveReading(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = SaveReadingInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const row = readingRow(parsed.data, m.timezone);
  if ("ok" in row) return row;
  const { error } = await db
    .from("usage_readings")
    .insert({ ...row, org_id: m.orgId, machine_id: parsed.data.machineId, source: "dashboard" });
  if (error) return dbFail(error);
  return done;
}

export async function updateReading(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = UpdateReadingInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const row = readingRow(parsed.data, m.timezone);
  if ("ok" in row) return row;
  const { data, error } = await db.from("usage_readings").update(row).eq("id", parsed.data.id).eq("org_id", m.orgId).select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}
