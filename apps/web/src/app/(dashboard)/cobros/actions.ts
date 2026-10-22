"use server";

import { money } from "@bitacora/billing";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { type ActionState, dbFailure, failure, formValues } from "@/lib/action";
import { billingTerms, periodsUntil, runDates } from "@/lib/billing/period";
import { billedThrough, loadOrgTerms } from "@/lib/billing/run-data";
import { createDraftRun, refreshDraftRun, type StoredRun } from "@/lib/billing/runs";
import { parseDollars } from "@/lib/money";
import { prepareCollections } from "@/lib/agents/collections";
import { agentHost, aiConfigured } from "@/lib/agents/host";
import { reviewRunNow } from "@/lib/agents/review";
import { requireMembership, requireUser } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { isLocalDate, wallToIso } from "@/lib/time";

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
 * Drafts every billing period that starts on or before a date, for every signed contract, each
 * under its own cadence (the contract's, else the org's). A contract behind on billing gets one
 * draft per missed period; periods already covered by a run are left alone.
 */
export async function createDueRuns(_: ActionState, form: FormData): Promise<ActionState & { created?: number }> {
  const m = await requireMembership();
  const until = String(form.get("hasta") ?? "");
  if (!isLocalDate(until)) return failure("contracts.badDate");
  const supabase = await createClient();
  const [org, contracts, billed] = await Promise.all([
    loadOrgTerms(supabase, m.orgId),
    supabase.from("contracts").select("id, start_at, end_at, billing_cadence, payment_terms_days").eq("org_id", m.orgId).in("status", ["active", "closed"]),
    billedThrough(supabase, m.orgId, m.timezone),
  ]);
  if (contracts.error) return dbFailure(contracts.error);

  let created = 0;
  for (const c of contracts.data) {
    const { cadence } = billingTerms(org, c);
    for (const p of periodsUntil(cadence, c.start_at, c.end_at, m.timezone, billed.get(c.id) ?? null, until)) {
      try {
        const r = await createDraftRun(supabase, m.orgId, c.id, p.from, p.to, m.timezone);
        if (r && "error" in r) return dbFailure(r.error);
        if (r) created++;
      } catch (e) {
        return failure("billing.calcFailed", { message: e instanceof Error ? e.message : String(e) });
      }
    }
  }
  refresh();
  return { ok: true, created };
}

const ContractBilling = z.object({
  cadence: z.enum(["monthly", "semimonthly", "weekly", "contract_end"]).optional(),
  terms: z.coerce.number().int().min(0).max(180).optional(),
});

/** Sets a contract's own cadence and payment terms; blank means "use the org's". */
export async function updateContractBilling(contractId: string, _: ActionState, form: FormData): Promise<ActionState> {
  const m = await requireMembership();
  const parsed = ContractBilling.safeParse(formValues(form));
  if (!parsed.success) return failure("billing.terms.invalid");
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("contracts")
    .update({ billing_cadence: parsed.data.cadence ?? null, payment_terms_days: parsed.data.terms ?? null })
    .eq("id", contractId)
    .eq("org_id", m.orgId)
    .select("id");
  if (error) return dbFailure(error);
  if (!data.length) return failure("errors.forbidden");
  refresh(undefined, contractId);
  return { ok: true };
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

/** The billing reviewer on one draft, now (the hourly batch does the rest). */
export async function reviewRun(runId: string): Promise<ActionState> {
  const m = await requireMembership();
  if (m.role !== "owner") return failure("errors.forbidden");
  if (!aiConfigured()) return failure("agents.noKey");
  const admin = createAdminClient();
  const budget = await agentHost(admin, { orgId: m.orgId, timezone: m.timezone, source: "dashboard" }).budget("billing_reviewer");
  if (!budget.allowed) return failure(budget.reason === "cap_reached" ? "agents.errors.capped" : "agents.errors.disabled");
  const r = await reviewRunNow(admin, m.orgId, runId);
  if ("error" in r) return failure(r.error === "not_draft" ? "agents.errors.notDraft" : `agents.errors.${r.error}`);
  refresh(runId);
  return { ok: true };
}

/** Collections: a reminder draft for each customer with overdue bills. */
export async function prepareReminders(): Promise<ActionState> {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  if (m.role !== "owner") return failure("errors.forbidden");
  if (!aiConfigured()) return failure("agents.noKey");
  const admin = createAdminClient();
  const budget = await agentHost(admin, { orgId: m.orgId, timezone: m.timezone, source: "dashboard" }).budget("collections");
  if (!budget.allowed) return failure(budget.reason === "cap_reached" ? "agents.errors.capped" : "agents.errors.disabled");
  const r = await prepareCollections(admin, m.orgId, user.id);
  revalidatePath("/cobros");
  if (r.capped && r.drafted === 0) return failure("agents.errors.capped");
  return { ok: true };
}
