import { calculate, localPeriod } from "@bitacora/billing";
import { describe, expect, it } from "vitest";
import { loadBillingInput } from "../src/index";
import { ORG_A, ORG_B, signIn } from "./local";

// Phase 3 acceptance through the API: an imported schedule becomes contracts that bill
// correctly. Names are unique per run so the test can run again on the same database.
const run = Date.now().toString(36);
const TZ = "America/El_Salvador";

const policyConfig = {
  schemaVersion: 1,
  name: `Prueba API ${run}`,
  rates: { day: 10_000, week: 50_000 },
  cascade: true,
};

function schedule(policyId: string) {
  return {
    policy_id: policyId,
    customers: [{ name: `Cliente ${run}`, phone_whatsapp: "+50370001111" }],
    machines: [
      { name: `Excavadora ${run}`, category: `Excavadoras ${run}` },
      { name: `Miniexcavadora ${run}` },
    ],
    contracts: [
      {
        customer: `cliente ${run}`,
        reference: `H-${run}`,
        start_at: "2026-01-05T00:00:00-06:00",
        end_at: "2026-01-10T00:00:00-06:00",
        status: "closed",
        machines: [{ machine: `Miniexcavadora ${run}`, on_rent_at: "2026-01-05T00:00:00-06:00", off_rent_at: "2026-01-10T00:00:00-06:00" }],
      },
      {
        customer: `Cliente ${run}`,
        reference: `A-${run}`,
        // Mon Mar 3 through Thu Mar 13, 2031 (the end date counts whole, so off rent at midnight after it).
        start_at: "2031-03-03T00:00:00-06:00",
        end_at: "2031-03-14T00:00:00-06:00",
        status: "active",
        machines: [
          {
            machine: `Excavadora ${run}`,
            on_rent_at: "2031-03-03T00:00:00-06:00",
            off_rent_at: "2031-03-14T00:00:00-06:00",
            rate_overrides: { day: 9_000 },
          },
        ],
      },
    ],
  };
}

describe("schedule import → draft bill", () => {
  it("imports a schedule and bills the imported contract correctly", async () => {
    const owner = await signIn("owner@demo.test");
    const { data: policyId, error: policyError } = await owner.rpc("save_policy", {
      p_org: ORG_A,
      p_policy: null as unknown as string,
      p_name: policyConfig.name,
      p_config: policyConfig,
    });
    expect(policyError).toBeNull();

    const { data: stats, error } = await owner.rpc("import_schedule", { p_org: ORG_A, p: schedule(policyId!) });
    expect(error).toBeNull();
    expect(stats).toEqual({
      customers_created: 1,
      customers_matched: 0,
      machines_created: 2,
      machines_matched: 0,
      categories_created: 1,
      contracts_created: 2,
      contracts_skipped: 0,
    });

    const { data: contract } = await owner
      .from("contracts")
      .select("id, status, policy_snapshot")
      .eq("reference", `A-${run}`)
      .single();
    expect(contract!.status).toBe("active");
    expect((contract!.policy_snapshot as { name: string }).name).toBe(policyConfig.name);

    const input = await loadBillingInput(owner, ORG_A, contract!.id, "2031-03-01", "2031-03-31", TZ);
    const result = calculate(input!);
    // 10 billable days (Mon–Sat): 1 week at the policy price, then 4 days at the customer's $90.
    expect(result.lines.map((l) => [l.code, l.quantity, l.unit, l.amountCents])).toEqual([
      ["rental", 1, "week", 50_000],
      ["rental", 4, "day", 36_000],
    ]);
    expect(result.totalCents).toBe(86_000 + 11_180);
    expect(result.period).toEqual(localPeriod("2031-03-01", "2031-03-31", TZ));

    // Importing the same file again creates nothing.
    const again = await owner.rpc("import_schedule", { p_org: ORG_A, p: schedule(policyId!) });
    expect(again.data).toMatchObject({ contracts_created: 0, contracts_skipped: 2, customers_matched: 1, machines_matched: 2 });
  });

  it("is for owners only, and only into their own org", async () => {
    const staff = await signIn("staff@demo.test");
    const other = await signIn("owner@otra.test");
    const empty = { customers: [], machines: [], contracts: [] };
    expect((await staff.rpc("import_schedule", { p_org: ORG_A, p: empty })).error?.code).toBe("42501");
    expect((await other.rpc("import_schedule", { p_org: ORG_A, p: empty })).error?.code).toBe("42501");
    expect((await other.rpc("import_schedule", { p_org: ORG_B, p: empty })).error).toBeNull();
  });
});

describe("contracts through the API", () => {
  it("staff can create and sign contracts; other orgs can't see them", async () => {
    const staff = await signIn("staff@demo.test");
    const { data: machine } = await staff
      .from("machines")
      .insert({ org_id: ORG_A, name: `Miniexcavadoras ${run}` })
      .select("id")
      .single();
    const { data: id, error } = await staff.rpc("create_contract", {
      p_org: ORG_A,
      p: {
        customer: { name: `Cliente staff ${run}` },
        start_at: "2032-01-05T07:00:00-06:00",
        sign: true,
        machines: [{ machine_id: machine!.id }],
      },
    });
    expect(error).toBeNull();
    const { data: c } = await staff.from("contracts").select("status, policy_snapshot").eq("id", id!).single();
    expect(c!.status).toBe("active");

    const other = await signIn("owner@otra.test");
    const { data: hidden } = await other.from("contracts").select("id").eq("id", id!);
    expect(hidden).toEqual([]);
    expect((await other.rpc("sign_contract", { p_contract: id! })).error?.code).toBe("P0002");
    expect(await loadBillingInput(other, ORG_A, id!, "2032-01-01", "2032-01-31", TZ)).toBeNull();
  });

  it("staff cannot change billing policies", async () => {
    const staff = await signIn("staff@demo.test");
    const { error } = await staff.rpc("save_policy", {
      p_org: ORG_A,
      p_policy: "a2000000-0000-4000-a000-000000000001",
      p_name: "Mía",
      p_config: policyConfig,
    });
    expect(error).not.toBeNull();
    const owner = await signIn("owner@demo.test");
    const { data } = await owner.from("billing_policies").select("name").eq("id", "a2000000-0000-4000-a000-000000000001").single();
    expect(data!.name).not.toBe("Mía");
  });
});
