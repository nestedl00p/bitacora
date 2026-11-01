"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { REASON_CODES } from "@/lib/qr/types";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput, localInputToIso } from "@/lib/time";

// Downtime from the dashboard. RLS lets any member write events; the database keeps events on a
// machine from overlapping, fills in the contract and who logged or closed each one, lets only
// owners change the customer's confirmation, and writes every change to the audit log.

/** A minute of slack for clocks and for "now" typed into the form. */
const SLACK_MS = 60_000;

const EventInput = z.object({
  startedAt: z.string(),
  endedAt: z.string().optional(),
  reason: z.enum(REASON_CODES),
  notes: z.string().max(1000).optional(),
  customerStatus: z.enum(["pending", "confirmed", "disputed"]).optional(),
});

function revalidate() {
  revalidatePath("/flota", "layout");
  revalidatePath("/atencion");
  revalidatePath("/contratos", "layout");
  revalidatePath("/paros", "layout");
}

/** Validated instants for the form's local times, or an error key. */
function times(input: { startedAt: string; endedAt?: string }, tz: string): { start: string; end: string | null } | { error: string } {
  const start = localInputToIso(input.startedAt, tz);
  const end = input.endedAt ? localInputToIso(input.endedAt, tz) : null;
  if (!start || (input.endedAt && !end)) return { error: "contracts.badDate" };
  const now = Date.now() + SLACK_MS;
  if (Date.parse(start) > now || (end && Date.parse(end) > now)) return { error: "downtime.future" };
  if (end && end <= start) return { error: "downtime.endBeforeStart" };
  return { start, end };
}

export async function openDowntime(machineId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = EventInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const span = times(parsed.data, m.timezone);
  if ("error" in span) return failure(span.error);

  const supabase = await createClient();
  const { error } = await supabase.from("downtime_events").insert({
    org_id: m.orgId,
    machine_id: machineId,
    started_at: span.start,
    ended_at: span.end,
    reason_code: parsed.data.reason,
    notes: parsed.data.notes ?? null,
    source: "dashboard",
  });
  if (error) return dbFailure(error);
  revalidate();
  return { ok: true };
}

export async function closeDowntime(eventId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  // No time given means now (the quick close button on the machine page).
  const raw = form.get("at")?.toString();
  const at = raw ? localInputToIso(raw, m.timezone) : new Date().toISOString();
  if (!at) return failure("contracts.badDate");
  if (Date.parse(at) > Date.now() + SLACK_MS) return failure("downtime.future");

  const supabase = await createClient();
  const { data: event } = await supabase.from("downtime_events").select("started_at").eq("id", eventId).eq("org_id", m.orgId).maybeSingle();
  if (!event) return failure("errors.forbidden");
  if (Date.parse(at) <= Date.parse(event.started_at)) return failure("downtime.endBeforeStart");
  const { data, error } = await supabase
    .from("downtime_events")
    .update({ ended_at: at })
    .eq("id", eventId)
    .eq("org_id", m.orgId)
    .is("ended_at", null)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("downtime.alreadyClosed");
  revalidate();
  return { ok: true };
}

export async function updateDowntime(eventId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = EventInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const span = times(parsed.data, m.timezone);
  if ("error" in span) return failure(span.error);

  const supabase = await createClient();
  const { data: event } = await supabase
    .from("downtime_events")
    .select("started_at, ended_at")
    .eq("id", eventId)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!event) return failure("errors.forbidden");
  // The form shows minutes; a time left as it was keeps its stored seconds, so saving a note
  // doesn't count as changing the times (which would ask the customer to confirm again).
  const same = (iso: string | null, input: string | undefined) => (iso === null ? !input : isoToLocalInput(iso, m.timezone) === input);

  const { data, error } = await supabase
    .from("downtime_events")
    .update({
      ...(same(event.started_at, parsed.data.startedAt) ? {} : { started_at: span.start }),
      ...(same(event.ended_at, parsed.data.endedAt) ? {} : { ended_at: span.end }),
      reason_code: parsed.data.reason,
      notes: parsed.data.notes ?? null,
      // Staff never send it, so their edits leave the confirmation to the database rules.
      ...(m.role === "owner" && parsed.data.customerStatus ? { customer_status: parsed.data.customerStatus } : {}),
    })
    .eq("id", eventId)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  revalidate();
  return { ok: true };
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
