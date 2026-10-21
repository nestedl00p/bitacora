import "server-only";
import { type BillingInputRaw, type BillingResult, calculate } from "@bitacora/billing";
import { type Json, loadBillingInput } from "@bitacora/db";
import type { createClient } from "../supabase/server";
import { runDates, sameResult } from "./period";

type Client = Awaited<ReturnType<typeof createClient>>;
type DbError = { code?: string; hint?: string | null; details?: string | null; message: string };

export interface StoredRun {
  id: string;
  contract_id: string;
  period_start: string;
  period_end: string;
  result: unknown;
}

/** Engine input and result for one contract over local dates [from, to], with a run's adjustments when `runId` is given. */
export async function computeRun(
  db: Client,
  orgId: string,
  contractId: string,
  from: string,
  to: string,
  tz: string,
  runId?: string,
): Promise<{ input: BillingInputRaw; result: BillingResult } | null> {
  const input = await loadBillingInput(db, orgId, contractId, from, to, tz, runId);
  if (!input) return null;
  return { input, result: calculate(input) };
}

const stored = (input: BillingInputRaw, result: BillingResult) => ({
  input: input as unknown as NonNullable<Json>,
  result: result as unknown as NonNullable<Json>,
  total_cents: result.totalCents,
  engine_version: result.engineVersion,
});

/** Saves the bill for a contract and period as a new draft run. */
export async function createDraftRun(
  db: Client,
  orgId: string,
  contractId: string,
  from: string,
  to: string,
  tz: string,
): Promise<{ id: string } | { error: DbError } | null> {
  const bill = await computeRun(db, orgId, contractId, from, to, tz);
  if (!bill) return null;
  const { data, error } = await db
    .from("billing_runs")
    .insert({
      org_id: orgId,
      contract_id: contractId,
      period_start: bill.result.period.start,
      period_end: bill.result.period.end,
      status: "draft",
      ...stored(bill.input, bill.result),
    })
    .select("id")
    .single();
  return error ? { error } : { id: data.id };
}

/**
 * Recalculates a draft from what is stored now and saves the new result if it differs.
 * `changed` tells the caller that what the owner reviewed is no longer what would be issued.
 */
export async function refreshDraftRun(db: Client, orgId: string, run: StoredRun, tz: string): Promise<{ changed: boolean } | { error: DbError }> {
  const { from, to } = runDates(run.period_start, run.period_end, tz);
  const bill = await computeRun(db, orgId, run.contract_id, from, to, tz, run.id);
  if (!bill) return { error: { message: "contract not found" } };
  if (sameResult(run.result as BillingResult, bill.result)) return { changed: false };
  const { error } = await db.from("billing_runs").update(stored(bill.input, bill.result)).eq("id", run.id).eq("status", "draft");
  return error ? { error } : { changed: true };
}
