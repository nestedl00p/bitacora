import "server-only";
import { type BillingResult, calculate } from "@bitacora/billing";
import { loadBillingInput } from "@bitacora/db";
import { createClient } from "../supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;

/**
 * The draft bill for one contract over local dates [from, to], computed by the engine from
 * what is stored now. Nothing is saved; saving it as a billing run is in ./runs.ts.
 */
export async function draftBill(
  supabase: Client,
  orgId: string,
  contractId: string,
  from: string,
  to: string,
  timezone: string,
): Promise<{ result: BillingResult } | { error: string }> {
  try {
    const input = await loadBillingInput(supabase, orgId, contractId, from, to, timezone);
    if (!input) return { error: "—" };
    return { result: calculate(input) };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
