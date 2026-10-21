import { type BillingResult, calculate } from "@bitacora/billing";
import { afterAll, describe, expect, it } from "vitest";
import { type Json, loadBillingInput } from "../src/index";
import { ORG_A, ORG_B, serviceClient, signIn } from "./local";

// Phase 7 through the API: a period is saved as a draft from the engine, adjusted, issued,
// paid, and its balance follows. Uses El Roble's open-ended seed contract in a far-future
// month, and undoes its own work so it can run again on the same database.
const TZ = "America/El_Salvador";
const CONTRACT = "a7000000-0000-4000-a000-000000000001";
const FROM = "2031-03-01";
const TO = "2031-03-31";
const START = "2031-03-01T06:00:00.000Z";

const cleanup: (() => PromiseLike<unknown>)[] = [];
afterAll(async () => {
  for (const step of cleanup.reverse()) await step();
});

/** Removes what an earlier, interrupted run of this test left behind (as the service role). */
async function clearPeriod() {
  const service = serviceClient();
  const { data: runs } = await service.from("billing_runs").select("id, status").eq("contract_id", CONTRACT).eq("period_start", START).neq("status", "void");
  for (const r of runs ?? []) {
    await service.from("payments").delete().eq("billing_run_id", r.id);
    if (r.status === "draft") await service.from("billing_runs").delete().eq("id", r.id);
    else await service.from("billing_runs").update({ status: "void", voided_at: new Date().toISOString(), void_reason: "test cleanup" }).eq("id", r.id);
  }
}

describe("billing runs", () => {
  it("reproduces the seeded runs from their stored input", async () => {
    const owner = await signIn("owner@demo.test");
    const { data: runs } = await owner.from("billing_runs").select("id, contract_id, period_start, period_end, input, result, total_cents").eq("org_id", ORG_A);
    expect(runs!.length).toBeGreaterThan(0);
    for (const r of runs!) {
      const stored = r.result as unknown as BillingResult;
      expect(calculate(r.input as never)).toEqual(stored);
      expect(r.total_cents).toBe(stored.totalCents);
    }
    // And the loader rebuilds the draft's input from the rows, adjustments included.
    const draft = runs!.find((r) => r.id === "a8000000-0000-4000-a000-000000000002")!;
    const input = await loadBillingInput(owner, ORG_A, draft.contract_id, "2026-10-12", "2026-10-24", TZ, draft.id);
    expect(calculate(input!)).toEqual(draft.result);
  });

  it("drafts, adjusts, issues and collects one period", async () => {
    await clearPeriod();
    const owner = await signIn("owner@demo.test");
    const staff = await signIn("staff@demo.test");

    // Draft from the engine.
    const input = (await loadBillingInput(owner, ORG_A, CONTRACT, FROM, TO, TZ))!;
    const result = calculate(input);
    expect(result.period.start).toBe(START);
    const { data: run, error } = await owner
      .from("billing_runs")
      .insert({
        org_id: ORG_A,
        contract_id: CONTRACT,
        period_start: result.period.start,
        period_end: result.period.end,
        engine_version: result.engineVersion,
        input: input as unknown as NonNullable<Json>,
        result: result as unknown as NonNullable<Json>,
        total_cents: result.totalCents,
      })
      .select("id")
      .single();
    expect(error).toBeNull();
    cleanup.push(async () => {
      await clearPeriod();
    });

    // Staff can see runs but not write them.
    const staffInsert = await staff.from("adjustments").insert({ org_id: ORG_A, billing_run_id: run!.id, amount_cents: -100, reason: "x" });
    expect(staffInsert.error?.code).toBe("42501");

    // A discount is an engine input: the draft is recalculated with it, taxed like any line.
    const { data: adj } = await owner
      .from("adjustments")
      .insert({ org_id: ORG_A, billing_run_id: run!.id, amount_cents: -10_000, reason: "Descuento por volumen" })
      .select("id")
      .single();
    const adjustedInput = (await loadBillingInput(owner, ORG_A, CONTRACT, FROM, TO, TZ, run!.id))!;
    const withAdjustment = calculate(adjustedInput);
    const tax = 1 + withAdjustment.taxRatePct / 100;
    expect(withAdjustment.lines.at(-1)).toMatchObject({ code: "adjustment", amountCents: -10_000, explanation_es: "Ajuste: Descuento por volumen" });
    expect(withAdjustment.totalCents).toBe(result.totalCents - Math.round(10_000 * tax));
    await owner
      .from("billing_runs")
      .update({ input: adjustedInput as unknown as NonNullable<Json>, result: withAdjustment as unknown as NonNullable<Json>, total_cents: withAdjustment.totalCents })
      .eq("id", run!.id);

    // Staff can't issue; the owner can, and the run gets the org's next number.
    expect((await staff.rpc("issue_billing_run", { p_run: run!.id, p_due_on: "2031-04-08" })).error?.code).toBe("42501");
    const { data: max } = await owner.from("billing_runs").select("number").eq("org_id", ORG_A).not("number", "is", null).order("number", { ascending: false }).limit(1);
    const { data: number, error: issueError } = await owner.rpc("issue_billing_run", { p_run: run!.id, p_due_on: "2031-04-08" });
    expect(issueError).toBeNull();
    expect(number).toBe((max?.[0]?.number ?? 0) + 1);

    // Issued runs and their adjustments are frozen.
    const edit = await owner.from("billing_runs").update({ total_cents: 1 }).eq("id", run!.id);
    expect(edit.error?.hint).toBe("immutable");
    const unadjust = await owner.from("adjustments").delete().eq("id", adj!.id);
    expect(unadjust.error?.hint).toBe("run_not_draft");

    // A second draft over the same days is refused.
    const overlap = await owner.from("billing_runs").insert({
      org_id: ORG_A,
      contract_id: CONTRACT,
      period_start: result.period.start,
      period_end: result.period.end,
      engine_version: result.engineVersion,
      input: {},
      result: { totalCents: 0 },
      total_cents: 0,
    });
    expect(overlap.error?.message).toContain("billing_runs_no_overlap");

    // Collecting it in two payments.
    const half = Math.floor(withAdjustment.totalCents / 2);
    let paid = 0;
    for (const amount of [half, withAdjustment.totalCents - half]) {
      paid += amount;
      const { error: payError } = await owner
        .from("payments")
        .insert({ org_id: ORG_A, contract_id: CONTRACT, billing_run_id: run!.id, amount_cents: amount, method: "transfer", paid_at: "2031-04-02T18:00:00Z" });
      expect(payError).toBeNull();
      const { data: balance } = await owner.from("billing_run_balances").select("outstanding_cents").eq("billing_run_id", run!.id).single();
      expect(balance!.outstanding_cents).toBe(withAdjustment.totalCents - paid);
    }

    // Other orgs see none of it.
    const other = await signIn("owner@otra.test");
    expect((await other.from("billing_run_balances").select("billing_run_id").eq("org_id", ORG_A)).data).toEqual([]);
    expect((await other.from("contract_balances").select("contract_id").eq("org_id", ORG_A)).data).toEqual([]);
    expect((await other.from("contract_balances").select("org_id")).data!.every((b) => b.org_id === ORG_B)).toBe(true);
  });
});
