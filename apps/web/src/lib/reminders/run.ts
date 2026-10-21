import "server-only";
import { PolicySchema } from "@bitacora/billing";
import type { Database, Json } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { formatInTimeZone } from "date-fns-tz";
import { fetchAll, loadMachineDue } from "../maintenance-data";
import { repeatBreakdowns } from "@bitacora/agents";
import { summarizeDigest } from "../agents/digest";
import { addDays, monthBounds, wallToIso } from "../time";
import { DOWNTIME_PROMPTS, DowntimePayload } from "../whatsapp/templates";
import { type DowntimeItem, type OrgInfo, type Prompt, type ReminderInput, planReminders } from "./plan";

// Loads what planReminders needs for one org with the service role, then applies the plan:
// auto-confirms, and queues messages (skipping any whose dedupe key was queued before).

type Db = SupabaseClient<Database>;

/** Ids per `in (…)` filter, so the request URL stays short. */
const CHUNK = 100;

function chunks<T>(list: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += CHUNK) out.push(list.slice(i, i + CHUNK));
  return out;
}

const check = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** The no-reply rule of the policy a machine is billed under; the schema's defaults without one. */
function noReplyRule(snapshot: Json | null | undefined): DowntimeItem["noReply"] {
  const parsed = snapshot ? PolicySchema.safeParse(snapshot) : null;
  const d = parsed?.success ? parsed.data.downtime : PolicySchema.parse({ name: "x", rates: { day: 1 }, schemaVersion: 1 }).downtime;
  return { afterHours: d.replyWindowHours, action: d.noReply };
}

const isHourly = (snapshot: Json | null | undefined) => {
  const parsed = snapshot ? PolicySchema.safeParse(snapshot) : null;
  return !!parsed?.success && !!parsed.data.rates.hour;
};

/** Downtime in the last 30 days, for the owner copilot's repeat-breakdown alerts, when the org runs it. */
async function loadRepeatBreakdowns(db: Db, orgId: string, now: number): Promise<string[]> {
  const { data: budget } = await db.rpc("agent_budget", { p_org: orgId, p_agent: "owner_copilot" });
  if (!(budget as { allowed?: boolean } | null)?.allowed) return [];
  const since = new Date(now - 30 * 86_400_000).toISOString();
  const events = check(await db.from("downtime_events").select("started_at, reason_code, machines(name)").eq("org_id", orgId).gte("started_at", since));
  return repeatBreakdowns(
    events.map((e) => ({ machine: e.machines?.name ?? "", startedAt: e.started_at, reasonCode: e.reason_code })),
    now,
  );
}

export async function loadReminderInput(db: Db, org: OrgInfo, now: number): Promise<ReminderInput> {
  const tz = org.timezone;
  const today = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const nowIso = new Date(now).toISOString();

  const [owners, events, runs, ending, drafts, contracts, flagged, machines, repeated] = await Promise.all([
    db.from("org_members").select("phone_whatsapp").eq("org_id", org.id).eq("role", "owner").not("phone_whatsapp", "is", null),
    fetchAll((from, to) =>
      db
        .from("downtime_events")
        .select(
          "id, machine_id, started_at, ended_at, reason_code, customer_status, machines(name), contracts(policy_snapshot, customers(name, phone_whatsapp), contract_machines(machine_id, policy_snapshot))",
        )
        .eq("org_id", org.id)
        .or("ended_at.is.null,customer_status.neq.confirmed")
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) =>
      db
        .from("billing_runs")
        .select("id, due_on, period_start, period_end, contracts(reference, customers(name, phone_whatsapp))")
        .eq("org_id", org.id)
        .eq("status", "issued")
        .lt("due_on", today)
        .order("id")
        .range(from, to),
    ),
    db
      .from("contracts")
      .select("id, end_at, customers(name, phone_whatsapp), contract_machines(off_rent_at, machines(name))")
      .eq("org_id", org.id)
      .eq("status", "active")
      .gt("end_at", nowIso)
      .lte("end_at", new Date(now + 3 * 86_400_000).toISOString()),
    // Last day today or tomorrow: the period ends (exclusive) after today's start and by the day after tomorrow's.
    db
      .from("billing_runs")
      .select("id, contracts(customers(name))")
      .eq("org_id", org.id)
      .eq("status", "draft")
      .gt("period_end", wallToIso(today, "00:00", tz))
      .lte("period_end", wallToIso(addDays(today, 2), "00:00", tz)),
    fetchAll((from, to) =>
      db
        .from("contracts")
        .select("id, start_at, policy_snapshot, customers(name), contract_machines(policy_snapshot)")
        .eq("org_id", org.id)
        .eq("status", "active")
        .order("id")
        .range(from, to),
    ),
    db
      .from("usage_readings")
      .select("id", { count: "exact", head: true })
      .eq("org_id", org.id)
      .overlaps("flags", ["decreased", "impossible_jump", "off_shift_use", "photo_mismatch"])
      .is("reviewed_at", null),
    loadMachineDue(db, org.id, tz, now),
    loadRepeatBreakdowns(db, org.id, now),
  ]);

  // Downtime prompts already queued or sent for these events.
  const promptRows = [];
  for (const ids of chunks(events.map((e) => e.id))) {
    promptRows.push(
      ...check(
        await db
          .from("notifications")
          .select("id, related_id, template, status, sent_at, payload")
          .eq("org_id", org.id)
          .in("related_id", ids)
          .in("template", [...DOWNTIME_PROMPTS]),
      ),
    );
  }
  const prompts = new Map<string, Prompt[]>();
  for (const p of promptRows) {
    const payload = DowntimePayload.safeParse(p.payload);
    if (!p.related_id || !payload.success) continue;
    const list = prompts.get(p.related_id) ?? [];
    list.push({ id: p.id, template: p.template, status: p.status, sentAt: p.sent_at, payload: payload.data });
    prompts.set(p.related_id, list);
  }

  // What is still owed on each overdue run (payments without a run count toward the oldest debts).
  const outstanding = new Map<string, number>();
  for (const ids of chunks(runs.map((r) => r.id))) {
    for (const b of check(await db.from("billing_run_balances").select("billing_run_id, outstanding_cents").in("billing_run_id", ids))) {
      outstanding.set(b.billing_run_id!, b.outstanding_cents ?? 0);
    }
  }

  // Hour-based contracts that have been on rent since before today, with no reading this month.
  const monthStart = wallToIso(monthBounds(today).from, "00:00", tz);
  const hourly = contracts.filter(
    (c) => Date.parse(c.start_at) < Date.parse(wallToIso(today, "00:00", tz)) && (isHourly(c.policy_snapshot) || c.contract_machines.some((cm) => isHourly(cm.policy_snapshot))),
  );
  const withReadings = new Set<string>();
  for (const ids of chunks(hourly.map((c) => c.id))) {
    const rows = check(await db.from("usage_readings").select("contract_id").in("contract_id", ids).gte("read_at", monthStart));
    for (const r of rows) if (r.contract_id) withReadings.add(r.contract_id);
  }

  return {
    org,
    now,
    ownerPhones: check(owners).map((o) => o.phone_whatsapp!),
    downtime: events.map((e) => {
      const machinePolicy = e.contracts?.contract_machines.find((cm) => cm.machine_id === e.machine_id && cm.policy_snapshot)?.policy_snapshot;
      return {
        id: e.id,
        machine: e.machines?.name ?? "",
        customer: e.contracts?.customers?.name ?? null,
        phone: e.contracts?.customers?.phone_whatsapp ?? null,
        startedAt: e.started_at,
        endedAt: e.ended_at,
        reasonCode: e.reason_code,
        status: e.customer_status,
        noReply: noReplyRule(machinePolicy ?? e.contracts?.policy_snapshot),
        prompts: prompts.get(e.id) ?? [],
      };
    }),
    overdueRuns: runs.map((r) => ({
      id: r.id,
      customer: r.contracts?.customers?.name ?? "",
      phone: r.contracts?.customers?.phone_whatsapp ?? null,
      dueOn: r.due_on!,
      outstandingCents: outstanding.get(r.id) ?? 0,
      periodStart: r.period_start,
      periodEnd: r.period_end,
      reference: r.contracts?.reference ?? null,
    })),
    endingContracts: check(ending).map((c) => ({
      id: c.id,
      customer: c.customers?.name ?? "",
      phone: c.customers?.phone_whatsapp ?? null,
      endAt: c.end_at!,
      // The machines still on rent at the end.
      machines: c.contract_machines.filter((cm) => cm.off_rent_at === null || Date.parse(cm.off_rent_at) >= Date.parse(c.end_at!)).map((cm) => cm.machines?.name ?? ""),
    })),
    closingDrafts: check(drafts).map((d) => ({ id: d.id, customer: d.contracts?.customers?.name ?? "" })),
    hourlyWithoutReadings: hourly.filter((c) => !withReadings.has(c.id)).map((c) => ({ id: c.id, customer: c.customers?.name ?? "" })),
    machines: machines
      .filter((m) => m.status !== "retired")
      .map((m) => ({ id: m.id, name: m.name, hourMeter: m.hourMeter, dues: m.dues, missing: m.missing })),
    flaggedReadings: flagged.count ?? 0,
    repeatBreakdowns: repeated,
  };
}

export interface RunResult {
  queued: number;
  autoConfirmed: number;
  digestLines: number;
}

/** One org, one run of the reminders job. Safe to repeat: dedupe keys stop repeats. */
export async function runReminders(db: Db, org: OrgInfo, now: number): Promise<RunResult> {
  const plan = planReminders(await loadReminderInput(db, org, now));
  await summarizeDigest(db, org, plan.notifications);

  let autoConfirmed = 0;
  for (const id of plan.autoConfirm) {
    const { data } = await db.rpc("auto_confirm_downtime", { p_notification: id });
    if (data) autoConfirmed++;
  }

  let queued = 0;
  if (plan.notifications.length) {
    const inserted = check(
      await db
        .from("notifications")
        .upsert(
          plan.notifications.map((n) => ({
            org_id: org.id,
            channel: "whatsapp" as const,
            template: n.template,
            to: n.to,
            payload: n.payload as { [key: string]: Json },
            related_id: n.related_id,
            dedupe_key: n.dedupe_key,
          })),
          { onConflict: "org_id,dedupe_key", ignoreDuplicates: true },
        )
        .select("id"),
    );
    queued = inserted.length;
  }
  return { queued, autoConfirmed, digestLines: plan.digest.length };
}
