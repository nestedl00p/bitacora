import { z } from "zod";
import {
  INSPECTION_RATINGS,
  MACHINE_CONDITIONS,
  inspectionProblem,
  isFinding,
  type InspectionEntry,
} from "@bitacora/maintenance";
import { type ActionResult, type Db, type Member, dbFail, done, fail, hundredths, tenths } from "./core";
import { parseDollars } from "./money";
import { isFuture, localInputToIso } from "./time";

export const ServiceInput = z.object({
  machineId: z.uuid(),
  kind: z.enum(["service", "repair"]),
  scheduleId: z.uuid().optional(),
  /** A repair can be tied to a stop, and close it. */
  downtimeId: z.uuid().optional(),
  closeStop: z.boolean().optional(),
  performedAt: z.string(),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  notes: z.string().max(1000).optional(),
  /** Required: 0 when there was no labor or other cost. */
  cost: z.string(),
  downFrom: z.string().optional(),
  downTo: z.string().optional(),
  condition: z.unknown(),
  /** Parts used from stock; the same part twice is added up. */
  parts: z.unknown().default([]),
  /** Checklist items that were checked; the rest are left out. */
  inspection: z.unknown().default([]),
});

const PartsInput = z
  .array(z.object({ partId: z.uuid(), quantity: z.number().positive().max(100_000) }))
  .max(50);

const InspectionInput = z.array(
  // Unknown or repeated items are caught by inspectionProblem.
  z.object({ item: z.string(), rating: z.enum(INSPECTION_RATINGS), note: z.string().nullish() }),
);

/** Parts merged by part, or null when any line is invalid. */
function partsUsed(raw: unknown): { part_id: string; quantity: number }[] | null {
  if (!Array.isArray(raw)) return null;
  const merged = new Map<string, number>();
  for (const line of raw as { partId?: unknown; quantity?: unknown }[]) {
    const id = String(line?.partId);
    merged.set(id, (merged.get(id) ?? 0) + Number(line?.quantity));
  }
  const parsed = PartsInput.safeParse([...merged].map(([partId, quantity]) => ({ partId, quantity: hundredths(quantity) })));
  return parsed.success ? parsed.data.map((p) => ({ part_id: p.partId, quantity: p.quantity })) : null;
}

/** Entries with notes kept only on findings. */
function inspectionEntries(raw: unknown): InspectionEntry[] | null {
  const parsed = InspectionInput.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data.map(({ item, rating, note }) => {
    const text = (note ?? "").trim().slice(0, 1000);
    return { item, rating, note: isFinding(rating) && text ? text : null };
  });
}

export async function saveService(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = ServiceInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues.some((i) => i.path[0] === "cost") ? "maintenance.costRequired" : "common.invalid");
  const d = parsed.data;
  if (d.kind === "service" && !d.scheduleId) return fail("common.invalid");
  const at = localInputToIso(d.performedAt, m.timezone);
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");
  const cost = parseDollars(d.cost);
  if (cost === null) return fail("maintenance.costRequired");
  if (cost === undefined) return fail("common.invalid");
  const parts = partsUsed(d.parts);
  if (!parts) return fail("common.invalid");
  const condition = z.enum(MACHINE_CONDITIONS).safeParse(d.condition);
  if (!condition.success) return fail("maintenance.inspection.conditionRequired");
  const inspection = inspectionEntries(d.inspection);
  if (!inspection) return fail("common.invalid");
  const problem = inspectionProblem(inspection);
  if (problem === "note_required") return fail("maintenance.inspection.noteRequired");
  if (problem) return fail("common.invalid");

  let down: { from: string; to: string } | null = null;
  if (d.kind === "service" && (d.downFrom || d.downTo)) {
    const from = d.downFrom ? localInputToIso(d.downFrom, m.timezone) : null;
    const to = d.downTo ? localInputToIso(d.downTo, m.timezone) : null;
    if (!from || !to) return fail("contracts.badDate");
    if (isFuture(to)) return fail("downtime.future");
    if (Date.parse(to) <= Date.parse(from)) return fail("downtime.endBeforeStart");
    down = { from, to };
  }

  // One transaction: the service or repair, its parts and its downtime are saved together or not at all.
  const { error } = await db.rpc("record_service", {
    p_org: m.orgId,
    p_machine: d.machineId,
    p_kind: d.kind,
    // The generated type has no null for it, but a repair sends SQL null: it resets no schedule.
    p_schedule: d.kind === "service" ? d.scheduleId! : (null as unknown as string),
    p_performed_at: at,
    p_hour_meter: tenths(d.hourMeter),
    p_cost_cents: cost,
    p_parts: parts,
    p_condition: condition.data,
    p_inspection: inspection.map(({ item, rating, note }) => ({ item, rating, note: note ?? null })),
    ...(d.notes ? { p_notes: d.notes } : {}),
    ...(down ? { p_down_from: down.from, p_down_to: down.to } : {}),
    ...(d.kind === "repair" && d.downtimeId ? { p_downtime: d.downtimeId, p_close_downtime: d.closeStop === true } : {}),
  });
  if (error) return dbFail(error);
  return done;
}

export const UpdateMaintenanceInput = z.object({
  id: z.uuid(),
  performedAt: z.string(),
  hourMeter: z.coerce.number().nonnegative().max(999_999_999.9),
  notes: z.string().max(1000).optional(),
  cost: z.string(),
});

/** Edits a recorded service or repair: date, hour meter, cost and notes. Parts stay as recorded. */
export async function updateMaintenance(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = UpdateMaintenanceInput.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues.some((i) => i.path[0] === "cost") ? "maintenance.costRequired" : "common.invalid");
  const at = localInputToIso(parsed.data.performedAt, m.timezone);
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");
  const cost = parseDollars(parsed.data.cost);
  if (cost === null) return fail("maintenance.costRequired");
  if (cost === undefined) return fail("common.invalid");

  const { data, error } = await db
    .from("maintenance_events")
    .update({ performed_at: at, hour_meter: tenths(parsed.data.hourMeter), cost_cents: cost, notes: parsed.data.notes ?? null })
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}

export const ResolveFindingInput = z.object({ id: z.uuid(), resolutionNote: z.string().optional() });

/** Closes an inspection finding by hand, with what was done. Any member; the database records who. */
export async function resolveFinding(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = ResolveFindingInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const note = (parsed.data.resolutionNote ?? "").trim().slice(0, 1000);
  const { data, error } = await db
    .from("inspection_items")
    .update({ resolved_at: new Date().toISOString(), resolution_note: note || null })
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .in("rating", ["attention", "failed"])
    .is("resolved_at", null)
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("maintenance.inspection.alreadyResolved");
  return done;
}
