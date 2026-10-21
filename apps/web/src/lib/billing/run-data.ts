import "server-only";
import type { BillingInputRaw, BillingResult } from "@bitacora/billing";
import type { RunSummary } from "@/components/run-row";
import type { createClient } from "../supabase/server";
import { type Cadence, runDates, runState } from "./period";

type Client = Awaited<ReturnType<typeof createClient>>;

/** One billing run with its contract, adjustments, payments and (once issued) what is still owed. */
export async function loadRunDetail(db: Client, orgId: string, id: string) {
  const { data: run } = await db
    .from("billing_runs")
    .select(
      "id, number, status, contract_id, period_start, period_end, input, result, total_cents, due_on, issued_at, voided_at, void_reason, created_at, contracts(id, reference, status, billing_cadence, payment_terms_days, customers(id, name, tax_id)), adjustments(id, amount_cents, reason, created_at), payments(id, amount_cents, method, paid_at, reference)",
    )
    .eq("id", id)
    .eq("org_id", orgId)
    .order("created_at", { referencedTable: "adjustments" })
    .order("paid_at", { referencedTable: "payments" })
    .maybeSingle();
  if (!run) return null;
  const { data: balance } =
    run.status === "issued"
      ? await db.from("billing_run_balances").select("paid_cents, outstanding_cents").eq("billing_run_id", id).maybeSingle()
      : { data: null };
  const machineNames = Object.fromEntries(
    ((run.input as BillingInputRaw | null)?.machines ?? []).map((m) => [m.machineId, m.name ?? m.machineId]),
  );
  return {
    ...run,
    result: run.result as unknown as BillingResult,
    machineNames,
    paidCents: balance?.paid_cents ?? 0,
    outstandingCents: balance?.outstanding_cents ?? 0,
  };
}

export type RunDetail = NonNullable<Awaited<ReturnType<typeof loadRunDetail>>>;

/** Runs for the lists on Cobros and the contract page, newest period first, with what is still owed. */
export async function loadRunSummaries(
  db: Client,
  orgId: string,
  tz: string,
  today: string,
  contractId?: string,
): Promise<(RunSummary & { contractId: string; status: "draft" | "issued" | "void" })[]> {
  let runs = db
    .from("billing_runs")
    .select("id, number, status, contract_id, period_start, period_end, total_cents, due_on, contracts(customers(name))")
    .eq("org_id", orgId)
    .order("period_start", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(500);
  let balances = db.from("billing_run_balances").select("billing_run_id, outstanding_cents").eq("org_id", orgId);
  if (contractId) {
    runs = runs.eq("contract_id", contractId);
    balances = balances.eq("contract_id", contractId);
  }
  const [r, b] = await Promise.all([runs, balances]);
  if (r.error) throw r.error;
  if (b.error) throw b.error;
  const owed = new Map(b.data.map((x) => [x.billing_run_id!, x.outstanding_cents ?? 0]));
  return r.data.map((run) => {
    const outstanding = owed.get(run.id) ?? 0;
    return {
      id: run.id,
      contractId: run.contract_id,
      status: run.status,
      number: run.number,
      state: runState(run.status, outstanding, run.due_on, today),
      customer: run.contracts?.customers?.name ?? null,
      ...runDates(run.period_start, run.period_end, tz),
      totalCents: run.total_cents,
      outstandingCents: outstanding,
      dueOn: run.due_on,
    };
  });
}

/** The org's default billing cadence and payment terms. */
export async function loadOrgTerms(db: Client, orgId: string): Promise<{ billing_cadence: Cadence; payment_terms_days: number }> {
  const { data, error } = await db.from("orgs").select("billing_cadence, payment_terms_days").eq("id", orgId).single();
  if (error) throw error;
  return data;
}

/** The last local date already billed by a run that isn't void, per contract. */
export async function billedThrough(db: Client, orgId: string, tz: string, contractId?: string): Promise<Map<string, string>> {
  let q = db.from("billing_runs").select("contract_id, period_start, period_end").eq("org_id", orgId).neq("status", "void");
  if (contractId) q = q.eq("contract_id", contractId);
  const { data, error } = await q;
  if (error) throw error;
  const out = new Map<string, string>();
  for (const r of data) {
    const { to } = runDates(r.period_start, r.period_end, tz);
    if (to > (out.get(r.contract_id) ?? "")) out.set(r.contract_id, to);
  }
  return out;
}
