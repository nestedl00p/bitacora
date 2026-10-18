"use server";

import { money } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { monthPeriod, runDates } from "@/lib/billing/period";
import { createDraftRun, refreshDraftRun, type StoredRun } from "@/lib/billing/runs";
import { parseDollars } from "@/lib/money";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, isLocalDate, isoToLocalDate, monthBounds, wallToIso } from "@/lib/time";

// Billing runs, adjustments and payments. Writes are owner-only (RLS); these actions add the
// engine calls and the checks that need it.

type Client = Awaited<ReturnType<typeof createClient>>;

function refresh(runId?: string, contractId?: string) {
  revalidatePath("/", "layout");
  if (runId) revalidatePath(`/cobros/${runId}`);
  if (contractId) revalidatePath(`/contratos/${contractId}`);
}

async function loadRun(supabase: Client, orgId: string, runId: string) {
  const { data } = await supabase
    .from("billing_runs")
    .select("id, contract_id, status, period_start, period_end, result")
    .eq("id", runId)
    .eq("org_id", orgId)
    .maybeSingle();
  return data;
}

/** Saves the contract's bill for local dates [from, to] as a draft run and opens it. */
export async function createRun(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const from = String(form.get("desde") ?? "");
  const to = String(form.get("hasta") ?? "");
  if (!isLocalDate(from) || !isLocalDate(to) || to < from) return failure("contracts.badDate");
  const supabase = await createClient();
  let created: Awaited<ReturnType<typeof createDraftRun>>;
  try {
    created = await createDraftRun(supabase, m.orgId, contractId, from, to, m.timezone);
  } catch (e) {
    return failure("billing.calcFailed", { message: e instanceof Error ? e.message : String(e) });
  }
  if (!created) return failure("errors.forbidden");
  if ("error" in created) return dbFailure(created.error);
  refresh(created.id, contractId);
  redirect(`/cobros/${created.id}`);
}

/**
 * Drafts for every signed contract that reaches into a calendar month, clipped to each
 * contract's dates. When a contract already has runs in the month (billed weekly, say), the
 * draft covers the rest of the month after the last one; a month already covered is skipped.
 */
export async function createMonthRuns(_: ActionState, form: FormData): Promise<ActionState & { created?: number; skipped?: number }> {
  const m = await requireMembership();
  const month = String(form.get("mes") ?? "");
  if (!/^\d{4}-\d{2}$/.test(month) || !isLocalDate(`${month}-01`)) return failure("contracts.badDate");
  const supabase = await createClient();
  const monthStart = wallToIso(`${month}-01`, "00:00", m.timezone);
  const monthEnd = wallToIso(addDays(monthBounds(`${month}-01`).to, 1), "00:00", m.timezone);
  const [contracts, runs] = await Promise.all([
    supabase.from("contracts").select("id, start_at, end_at").eq("org_id", m.orgId).in("status", ["active", "closed"]).or(`end_at.is.null,end_at.gt."${monthStart}"`),
    supabase.from("billing_runs").select("contract_id, period_end").eq("org_id", m.orgId).neq("status", "void").gt("period_end", monthStart).lt("period_start", monthEnd),
  ]);
  if (contracts.error) return dbFailure(contracts.error);
  if (runs.error) return dbFailure(runs.error);
  // The last day already billed in the month, per contract.
  const billedThrough = new Map<string, string>();
  for (const r of runs.data) {
    const last = isoToLocalDate(new Date(Date.parse(r.period_end) - 1).toISOString(), m.timezone);
    if (last > (billedThrough.get(r.contract_id) ?? "")) billedThrough.set(r.contract_id, last);
  }

  let created = 0;
  let skipped = 0;
  for (const c of contracts.data) {
    const period = monthPeriod(month, c.start_at, c.end_at, m.timezone);
    if (!period) continue;
    const billed = billedThrough.get(c.id);
    const from = billed && billed >= period.from ? addDays(billed, 1) : period.from;
    if (from > period.to) {
      skipped++;
      continue;
    }
    try {
      const r = await createDraftRun(supabase, m.orgId, c.id, from, period.to, m.timezone);
      if (r && "id" in r) created++;
      else if (r?.error.message.includes("billing_runs_no_overlap")) skipped++;
      else if (r) return dbFailure(r.error);
    } catch (e) {
      return failure("billing.calcFailed", { message: e instanceof Error ? e.message : String(e) });
    }
  }
  refresh();
  return { ok: true, created, skipped };
}

export async function recalculateRun(runId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const run = await loadRun(supabase, m.orgId, runId);
  if (!run) return failure("errors.forbidden");
  if (run.status !== "draft") return failure("errors.runNotDraft");
  const r = await refreshDraftRun(supabase, m.orgId, run as StoredRun, m.timezone);
  if ("error" in r) return dbFailure(r.error);
  refresh(runId, run.contract_id);
  return { ok: true };
}

/**
 * Issues a draft. It is recalculated first: if the data changed since the owner looked, the new
 * result is saved and the owner is asked to review it instead of issuing something unseen.
 */
export async function issueRun(runId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const dueOn = String(form.get("vence") ?? "");
  if (!isLocalDate(dueOn)) return failure("contracts.badDate");
  const supabase = await createClient();
  const run = await loadRun(supabase, m.orgId, runId);
  if (!run) return failure("errors.forbidden");
  if (run.status !== "draft") return failure("errors.runNotDraft");
  const r = await refreshDraftRun(supabase, m.orgId, run as StoredRun, m.timezone);
  if ("error" in r) return dbFailure(r.error);
  if (r.changed) {
    refresh(runId, run.contract_id);
    return failure("billing.changedReview");
  }
  const { error } = await supabase.rpc("issue_billing_run", { p_run: runId, p_due_on: dueOn });
  if (error) return dbFailure(error);
  refresh(runId, run.contract_id);
  return { ok: true };
}

export async function deleteRun(runId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("billing_runs").delete().eq("id", runId).eq("org_id", m.orgId).eq("status", "draft").select("contract_id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.runNotDraft");
  refresh(undefined, data[0]!.contract_id);
  redirect("/cobros");
}

const VoidInput = z.object({ reason: z.string().min(3).max(500), rerun: z.literal("on").optional() });

/** Voids an issued run. With `rerun`, a new draft for the same period is created from today's data. */
export async function voidRun(runId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = VoidInput.safeParse(formValues(form));
  if (!parsed.success) return failure("billing.voidReasonRequired");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("billing_runs")
    .update({ status: "void", voided_at: new Date().toISOString(), void_reason: parsed.data.reason })
    .eq("id", runId)
    .eq("org_id", m.orgId)
    .eq("status", "issued")
    .select("contract_id, period_start, period_end");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.immutable");
  const run = data[0]!;
  refresh(runId, run.contract_id);
  if (!parsed.data.rerun) return { ok: true };

  const { from, to } = runDates(run.period_start, run.period_end, m.timezone);
  const created = await createDraftRun(supabase, m.orgId, run.contract_id, from, to, m.timezone);
  if (!created) return failure("errors.forbidden");
  if ("error" in created) return dbFailure(created.error);

  // The new draft keeps the voided run's adjustments; the owner can remove any that no longer apply.
  const { data: adjustments } = await supabase.from("adjustments").select("amount_cents, reason").eq("billing_run_id", runId).order("created_at").order("id");
  if (adjustments?.length) {
    const { error: copyError } = await supabase
      .from("adjustments")
      .insert(adjustments.map((a) => ({ org_id: m.orgId, billing_run_id: created.id, amount_cents: a.amount_cents, reason: a.reason })));
    if (copyError) return dbFailure(copyError);
    const fresh = await loadRun(supabase, m.orgId, created.id);
    const r = fresh && (await refreshDraftRun(supabase, m.orgId, fresh as StoredRun, m.timezone));
    if (r && "error" in r) return dbFailure(r.error);
  }
  redirect(`/cobros/${created.id}`);
}

const AdjustmentInput = z.object({ kind: z.enum(["discount", "charge"]), amount: z.string(), reason: z.string().min(3).max(300) });

/** Adds a discount or a charge to a draft and recalculates it (adjustments are taxed like any line). */
export async function addAdjustment(runId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = AdjustmentInput.safeParse(formValues(form));
  if (!parsed.success) return failure("billing.adjustments.invalid");
  const cents = parseDollars(parsed.data.amount);
  if (!cents) return failure("billing.adjustments.invalid");
  const supabase = await createClient();
  const run = await loadRun(supabase, m.orgId, runId);
  if (!run) return failure("errors.forbidden");
  const { error } = await supabase.from("adjustments").insert({
    org_id: m.orgId,
    billing_run_id: runId,
    amount_cents: parsed.data.kind === "discount" ? -cents : cents,
    reason: parsed.data.reason,
  });
  if (error) return dbFailure(error);
  const r = await refreshDraftRun(supabase, m.orgId, run as StoredRun, m.timezone);
  if ("error" in r) return dbFailure(r.error);
  refresh(runId, run.contract_id);
  return { ok: true };
}

export async function removeAdjustment(runId: string, adjustmentId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const run = await loadRun(supabase, m.orgId, runId);
  if (!run) return failure("errors.forbidden");
  const { error } = await supabase.from("adjustments").delete().eq("id", adjustmentId).eq("billing_run_id", runId);
  if (error) return dbFailure(error);
  const r = await refreshDraftRun(supabase, m.orgId, run as StoredRun, m.timezone);
  if ("error" in r) return dbFailure(r.error);
  refresh(runId, run.contract_id);
  return { ok: true };
}

const PaymentInput = z.object({
  runId: z.uuid().optional(),
  amount: z.string(),
  method: z.enum(["cash", "transfer", "check", "card", "other"]),
  date: z.string(),
  reference: z.string().max(120).optional(),
});

/**
 * Records a payment on a contract, optionally against one issued run. A payment larger than
 * that run's balance is refused: record it without a run to leave credit on the contract.
 */
export async function recordPayment(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = PaymentInput.safeParse(formValues(form));
  if (!parsed.success) return failure("common.invalid");
  const p = parsed.data;
  const cents = parseDollars(p.amount);
  if (!cents) return failure("billing.payments.badAmount");
  if (!isLocalDate(p.date)) return failure("contracts.badDate");
  const supabase = await createClient();

  if (p.runId) {
    const { data: balance } = await supabase.from("billing_run_balances").select("outstanding_cents").eq("billing_run_id", p.runId).maybeSingle();
    if (!balance) return failure("errors.paymentRun");
    if (cents > (balance.outstanding_cents ?? 0)) {
      return failure("billing.payments.overpay", { amount: money(balance.outstanding_cents ?? 0) });
    }
  }

  const { error } = await supabase.from("payments").insert({
    org_id: m.orgId,
    contract_id: contractId,
    billing_run_id: p.runId ?? null,
    amount_cents: cents,
    method: p.method,
    // A payment date has no time; noon keeps it on that day in the org's time zone.
    paid_at: wallToIso(p.date, "12:00", m.timezone),
    reference: p.reference ?? null,
  });
  if (error) return dbFailure(error);
  refresh(p.runId, contractId);
  return { ok: true };
}

/** Removes a payment recorded by mistake (the audit log keeps it). */
export async function deletePayment(paymentId: string): Promise<ActionState> {
  const m = await requireMembership();
  const supabase = await createClient();
  const { data, error } = await supabase.from("payments").delete().eq("id", paymentId).eq("org_id", m.orgId).select("contract_id, billing_run_id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  refresh(data[0]!.billing_run_id ?? undefined, data[0]!.contract_id);
  return { ok: true };
}
