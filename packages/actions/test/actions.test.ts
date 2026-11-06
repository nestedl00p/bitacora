import { describe, expect, it } from "vitest";
import { ACTIONS, type Db, type Member, closeDowntime, openDowntime, run, saveExpense, saveFuel, saveReading, saveService } from "../src";

const member: Member = { orgId: "00000000-0000-4000-8000-000000000001", role: "mechanic", timezone: "America/El_Salvador", fuelUnit: "gal" };
const machineId = "00000000-0000-4000-8000-000000000002";

/** Records what each write would send; every query resolves with no error and one row. */
function fakeDb() {
  const calls: { table: string; op: string; row?: unknown }[] = [];
  const chain = (table: string, op: string, row?: unknown) => {
    calls.push({ table, op, row });
    const result = { data: [{ id: "new-id", started_at: "2026-11-01T00:00:00Z" }], error: null };
    const q: Record<string, unknown> = {
      then: (resolve: (v: unknown) => void) => resolve(result),
      single: async () => ({ data: result.data[0], error: null }),
      maybeSingle: async () => ({ data: result.data[0], error: null }),
    };
    for (const k of ["select", "eq", "is", "in"]) q[k] = () => q;
    return q;
  };
  const db = {
    from: (table: string) => ({
      insert: (row: unknown) => chain(table, "insert", row),
      update: (row: unknown) => chain(table, "update", row),
      delete: () => chain(table, "delete"),
      select: () => chain(table, "select"),
    }),
    rpc: async (fn: string, args: unknown) => {
      calls.push({ table: fn, op: "rpc", row: args });
      return { error: null };
    },
  };
  return { db: db as unknown as Db, calls };
}

describe("validation before any write", () => {
  it("refuses a reading in the future", async () => {
    const { db, calls } = fakeDb();
    const r = await saveReading(db, member, { machineId, kind: "manual", hourMeter: "100", at: "2999-01-01T08:00" });
    expect(r).toEqual({ ok: false, key: "downtime.future" });
    expect(calls).toEqual([]);
  });

  it("refuses a stop that ends before it starts", async () => {
    const { db } = fakeDb();
    const r = await openDowntime(db, member, { machineId, reason: "repair", startedAt: "2026-11-01T10:00", endedAt: "2026-11-01T09:00" });
    expect(r).toEqual({ ok: false, key: "downtime.endBeforeStart" });
  });

  it("asks for a cost on a service", async () => {
    const { db } = fakeDb();
    const r = await saveService(db, member, { machineId, kind: "repair", performedAt: "2026-11-01T10:00", hourMeter: "10", condition: "operational" });
    expect(r).toEqual({ ok: false, key: "maintenance.costRequired" });
  });

  it("asks who holds the fund", async () => {
    const { db } = fakeDb();
    const r = await saveExpense(db, member, { paidAt: "2026-11-01T10:00", amount: "20", paidWith: "fund", paidFor: "general" });
    expect(r).toEqual({ ok: false, key: "payments.holderRequired" });
  });

  it("refuses ids that aren't uuids", async () => {
    const { db } = fakeDb();
    expect(await closeDowntime(db, member, { id: "nope" })).toEqual({ ok: false, key: "common.invalid" });
  });
});

describe("what gets written", () => {
  it("stores fuel in liters from the org's unit, with a decimal comma", async () => {
    const { db, calls } = fakeDb();
    const r = await saveFuel(db, member, { machineId, filledAt: "2026-11-01T10:00", amount: "10,5" });
    expect(r).toEqual({ ok: true });
    expect(calls[0]).toMatchObject({ table: "fuel_logs", op: "insert", row: { liters: 39.75, machine_id: machineId, org_id: member.orgId } });
  });

  it("merges the same part used twice and keeps notes only on findings", async () => {
    const { db, calls } = fakeDb();
    const partId = "00000000-0000-4000-8000-000000000003";
    const r = await saveService(db, member, {
      machineId,
      kind: "repair",
      performedAt: "2026-11-01T10:00",
      hourMeter: "10",
      cost: "0",
      condition: "operational",
      parts: [{ partId, quantity: 1 }, { partId, quantity: 0.5 }],
      inspection: [{ item: "engine_oil", rating: "good", note: "fine" }],
    });
    expect(r).toEqual({ ok: true });
    const args = calls[0]!.row as { p_parts: unknown; p_inspection: unknown };
    expect(args.p_parts).toEqual([{ part_id: partId, quantity: 1.5 }]);
    expect(args.p_inspection).toEqual([{ item: "engine_oil", rating: "good", note: null }]);
  });
});

describe("run", () => {
  const order = { supplier: "Repuestos SA", orderedOn: "2026-11-01" };

  it("refuses an operator an action outside their role, before any write", async () => {
    const { db, calls } = fakeDb();
    const r = await run("createOrder", db, { ...member, role: "operator" }, order);
    expect(r).toEqual({ ok: false, key: "errors.forbidden" });
    expect(calls).toEqual([]);
  });

  it("lets an operator log fuel", async () => {
    const { db } = fakeDb();
    const r = await run("saveFuel", db, { ...member, role: "operator" }, { machineId, filledAt: "2026-11-01T10:00", amount: "5" });
    expect(r).toEqual({ ok: true });
  });
});

describe("ACTIONS", () => {
  it("keeps operators to readings, fuel and stops", () => {
    const forOperator = Object.entries(ACTIONS).filter(([, a]) => (a.roles as readonly string[]).includes("operator")).map(([n]) => n);
    expect(forOperator.sort()).toEqual(["closeDowntime", "openDowntime", "saveFuel", "saveReading", "updateDowntime", "updateFuel", "updateReading"]);
  });
});
