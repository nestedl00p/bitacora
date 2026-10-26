import { calculate, localPeriod, PolicySchema } from "@bitacora/billing";
import { describe, expect, it } from "vitest";
import { ORG_TABLES, OWNER_ONLY_TABLES } from "../src/index";
import { anonClient, ORG_A, ORG_B, signIn } from "./local";

// Phase 2 acceptance through the real API path (PostgREST + RLS), complementing
// the pgTAP tests in supabase/tests/database.

describe.each([
  { email: "owner@demo.test", own: ORG_A, other: ORG_B },
  { email: "staff@demo.test", own: ORG_A, other: ORG_B },
  { email: "owner@otra.test", own: ORG_B, other: ORG_A },
])("$email", ({ email, own, other }) => {
  it.each(ORG_TABLES)("reads only its own org's rows in %s", async (table) => {
    const db = await signIn(email);
    const { data, error } = await db.from(table).select("org_id");
    expect(error).toBeNull();
    if (email.startsWith("staff") && OWNER_ONLY_TABLES.includes(table)) {
      expect(data).toEqual([]);
      return;
    }
    expect(data!.length).toBeGreaterThan(0);
    expect(new Set(data!.map((r) => r.org_id))).toEqual(new Set([own]));
  });

  it("sees only its own org", async () => {
    const db = await signIn(email);
    const { data } = await db.from("orgs").select("id");
    expect(data!.map((o) => o.id)).toEqual([own]);
  });

  it("cannot insert into the other org", async () => {
    const db = await signIn(email);
    const { error } = await db.from("downtime_events").insert({
      org_id: other,
      machine_id: other === ORG_B ? "b5000000-0000-4000-a000-000000000001" : "a5000000-0000-4000-a000-000000000002",
      started_at: new Date().toISOString(),
      reason_code: "repair",
    });
    expect(error?.code).toBe("42501");
  });

  it("cannot update the other org's rows", async () => {
    const db = await signIn(email);
    const { data } = await db.from("customers").update({ notes: "pwned" }).eq("org_id", other).select("id");
    expect(data).toEqual([]);
  });
});

describe("anonymous", () => {
  it.each(["orgs", ...ORG_TABLES] as const)("cannot read %s", async (table) => {
    const { data, error } = await anonClient().from(table).select("*");
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");
  });
});

describe("seed data", () => {
  it("stores policy configs the billing engine accepts, and bills a seeded contract", async () => {
    const db = await signIn("owner@demo.test");
    const { data: versions } = await db.from("billing_policy_versions").select("config");
    for (const v of versions!) expect(() => PolicySchema.parse(v.config)).not.toThrow();

    const { data: contract } = await db
      .from("contracts")
      .select("id, policy_snapshot, contract_machines(machine_id, slot, on_rent_at, off_rent_at, machines(name))")
      .eq("id", "a7000000-0000-4000-a000-000000000001")
      .single();
    const { data: downtime } = await db.from("downtime_events").select("*").eq("contract_id", contract!.id);
    const { data: holidays } = await db.from("holidays").select("date");

    const result = calculate({
      contractId: contract!.id,
      policy: contract!.policy_snapshot as never,
      machines: contract!.contract_machines.map((m) => ({
        machineId: m.machine_id,
        name: m.machines?.name,
        slot: m.slot ?? undefined,
        onRentAt: m.on_rent_at,
        offRentAt: m.off_rent_at,
      })),
      downtime: downtime!.map((e) => ({
        id: e.id,
        machineId: e.machine_id,
        startedAt: e.started_at,
        endedAt: e.ended_at,
        reasonCode: e.reason_code,
        customerStatus: e.customer_status,
      })),
      period: localPeriod("2026-10-01", "2026-10-31", "America/El_Salvador"),
      timezone: "America/El_Salvador",
      holidays: holidays!.map((h) => h.date),
    });
    // Excavadora 3 from Mon Oct 5 08:00: 23.7 billable days → 24 = one 24-day month ($2,400).
    // The 2.3-day repair leaves 21.5 days, but 3 weeks + 3.5 days ($2,775) is capped at the
    // month price, so under Mejor tarifa the credit is absorbed — and the bill says so.
    expect(result.lines.map((l) => [l.code, l.amountCents])).toEqual([
      ["rental", 240_000],
      ["downtime_info", 0],
    ]);
    expect(result.lines[1]!.explanation_es).toContain("reparación (12–14 oct)");
  });
});
