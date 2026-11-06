import { z } from "zod";
import { type ActionResult, type Db, type Member, dbFail, done, fail } from "./core";
import { isFuture, isoToLocalInput, localInputToIso } from "./time";

// RLS lets any member write events; the database keeps events on a machine from overlapping,
// fills in the contract and who logged or closed each one, lets only owners change the
// customer's confirmation, and writes every change to the audit log.

export const REASON_CODES = ["repair", "parts", "customer_damage", "weather", "maintenance", "other"] as const;

export const EventInput = z.object({
  startedAt: z.string(),
  endedAt: z.string().optional(),
  reason: z.enum(REASON_CODES),
  notes: z.string().max(1000).optional(),
  customerStatus: z.enum(["pending", "confirmed", "disputed"]).optional(),
});

export const OpenDowntimeInput = EventInput.extend({ machineId: z.uuid() });
export const UpdateDowntimeInput = EventInput.extend({ id: z.uuid() });
/** No time given means now (the quick close button). */
export const CloseDowntimeInput = z.object({ id: z.uuid(), at: z.string().optional() });

/** Validated instants for the form's local times, or a failure. */
function times(input: { startedAt: string; endedAt?: string | undefined }, tz: string) {
  const start = localInputToIso(input.startedAt, tz);
  const end = input.endedAt ? localInputToIso(input.endedAt, tz) : null;
  if (!start || (input.endedAt && !end)) return fail("contracts.badDate");
  if (isFuture(start) || (end && isFuture(end))) return fail("downtime.future");
  if (end && end <= start) return fail("downtime.endBeforeStart");
  return { start, end };
}

export async function openDowntime(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = OpenDowntimeInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const span = times(parsed.data, m.timezone);
  if ("ok" in span) return span;
  const { error } = await db.from("downtime_events").insert({
    org_id: m.orgId,
    machine_id: parsed.data.machineId,
    started_at: span.start,
    ended_at: span.end,
    reason_code: parsed.data.reason,
    notes: parsed.data.notes ?? null,
    source: "dashboard",
  });
  if (error) return dbFail(error);
  return done;
}

export async function closeDowntime(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = CloseDowntimeInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const at = parsed.data.at ? localInputToIso(parsed.data.at, m.timezone) : new Date().toISOString();
  if (!at) return fail("contracts.badDate");
  if (isFuture(at)) return fail("downtime.future");

  const { data: event } = await db.from("downtime_events").select("started_at").eq("id", parsed.data.id).eq("org_id", m.orgId).maybeSingle();
  if (!event) return fail("errors.forbidden");
  if (Date.parse(at) <= Date.parse(event.started_at)) return fail("downtime.endBeforeStart");
  const { data, error } = await db
    .from("downtime_events")
    .update({ ended_at: at })
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .is("ended_at", null)
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("downtime.alreadyClosed");
  return done;
}

export async function updateDowntime(db: Db, m: Member, input: unknown): Promise<ActionResult> {
  const parsed = UpdateDowntimeInput.safeParse(input);
  if (!parsed.success) return fail("common.invalid");
  const span = times(parsed.data, m.timezone);
  if ("ok" in span) return span;

  const { data: event } = await db
    .from("downtime_events")
    .select("started_at, ended_at")
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!event) return fail("errors.forbidden");
  // The form shows minutes; a time left as it was keeps its stored seconds, so saving a note
  // doesn't count as changing the times (which would ask the customer to confirm again).
  const same = (iso: string | null, input: string | undefined) => (iso === null ? !input : isoToLocalInput(iso, m.timezone) === input);

  const { data, error } = await db
    .from("downtime_events")
    .update({
      ...(same(event.started_at, parsed.data.startedAt) ? {} : { started_at: span.start }),
      ...(same(event.ended_at, parsed.data.endedAt) ? {} : { ended_at: span.end }),
      reason_code: parsed.data.reason,
      notes: parsed.data.notes ?? null,
      // Other roles never send it, so their edits leave the confirmation to the database rules.
      ...(m.role === "owner" && parsed.data.customerStatus ? { customer_status: parsed.data.customerStatus } : {}),
    })
    .eq("id", parsed.data.id)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFail(error);
  if (!data.length) return fail("errors.forbidden");
  return done;
}
