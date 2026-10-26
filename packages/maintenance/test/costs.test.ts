import { describe, expect, it } from "vitest";
import { averageFuelRate, fuelRates, meanBetweenRepairs, repairDowntime, repairDurability, supplierLeadTimes, yearSummary, type CostInputs } from "../src/costs";

const TZ = "America/El_Salvador";
const sv = (local: string) => Date.parse(`${local.replace(" ", "T")}:00-06:00`);

describe("repair durability", () => {
  const repairs = [
    { id: "r1", machineId: "m", performedAt: sv("2026-01-10 10:00"), hourMeter: 1000 },
    { id: "r2", machineId: "m", performedAt: sv("2026-03-11 10:00"), hourMeter: 1320 },
    { id: "r3", machineId: "m", performedAt: sv("2026-05-10 10:00"), hourMeter: 1500 },
  ];
  const readings = [{ machineId: "m", readAt: sv("2026-06-09 10:00"), hourMeter: 1650 }];

  it("measures hours and days until the next repair", () => {
    const d = repairDurability(repairs, readings, sv("2026-06-09 10:00"));
    expect(d.get("r1")).toMatchObject({ nextRepairId: "r2", hours: 320, days: 60, holding: false });
    expect(d.get("r2")).toMatchObject({ nextRepairId: "r3", hours: 180, days: 60 });
  });

  it("measures the last repair up to the latest reading and now", () => {
    const d = repairDurability(repairs, readings, sv("2026-06-09 10:00"));
    expect(d.get("r3")).toMatchObject({ nextRepairId: null, hours: 150, days: 30, holding: true });
  });

  it("bridges a meter replacement", () => {
    const swap = [
      { machineId: "m", readAt: sv("2026-02-01 08:00"), hourMeter: 1100 },
      { machineId: "m", readAt: sv("2026-02-01 09:00"), hourMeter: 0, kind: "meter_reset" as const },
    ];
    const d = repairDurability(
      [repairs[0]!, { id: "r2", machineId: "m", performedAt: sv("2026-03-11 10:00"), hourMeter: 220 }],
      swap,
      sv("2026-03-12 10:00"),
    );
    expect(d.get("r1")!.hours).toBe(320);
  });

  it("averages completed intervals only", () => {
    const d = [...repairDurability(repairs, readings, sv("2026-06-09 10:00")).values()];
    expect(meanBetweenRepairs(d)).toEqual({ hours: 250, days: 60 });
    expect(meanBetweenRepairs(d.filter((x) => x.holding))).toBeNull();
  });
});

describe("fuel rates", () => {
  const fills = [
    { id: "f1", machineId: "m", filledAt: sv("2026-10-05 07:30"), liters: 120, hourMeter: 4209.5 },
    { id: "f2", machineId: "m", filledAt: sv("2026-10-09 07:30"), liters: 95, hourMeter: 4232 },
    { id: "f3", machineId: "m", filledAt: sv("2026-10-12 07:30"), liters: 40, hourMeter: null },
    { id: "f4", machineId: "m", filledAt: sv("2026-10-14 06:45"), liters: 88, hourMeter: 4254 },
  ];

  it("divides each fill by the hours since the previous metered fill", () => {
    const r = fuelRates(fills);
    expect(r.get("f1")).toBeNull();
    expect(r.get("f2")).toBe(4.22);
    expect(r.get("f3")).toBeNull();
    expect(r.get("f4")).toBe(4);
  });

  it("averages as total liters over total hours", () => {
    expect(averageFuelRate(fills, fuelRates(fills))).toBe(4.11);
  });

  it("has no rate when the meter didn't move", () => {
    const r = fuelRates([fills[0]!, { ...fills[1]!, hourMeter: 4209.5 }]);
    expect(r.get("f2")).toBeNull();
  });
});

describe("year summary", () => {
  const inputs: CostInputs = {
    machines: [
      { id: "a", name: "Retro 3" },
      { id: "b", name: "Retro 5" },
    ],
    maintenance: [
      { machineId: "a", kind: "service", performedAt: sv("2026-09-01 09:00"), costCents: 4500 },
      { machineId: "a", kind: "repair", performedAt: sv("2026-10-14 16:00"), costCents: 6000 },
      { machineId: "a", kind: "service", performedAt: sv("2025-12-31 23:00"), costCents: 9999 },
      { machineId: "b", kind: "service", performedAt: sv("2026-03-01 09:00"), costCents: null },
    ],
    parts: [{ machineId: "a", usedAt: sv("2026-10-14 16:00"), quantity: 1.5, unitCostCents: 6801 }],
    fuel: [
      { machineId: "a", filledAt: sv("2026-10-05 07:30"), liters: 120, costCents: 13200 },
      { machineId: "a", filledAt: sv("2026-10-14 06:45"), liters: 88.5, costCents: null },
    ],
    income: [
      { machineId: "a", month: "2026-09-01", amountCents: 265000 },
      { machineId: "b", month: "2025-09-01", amountCents: 1 },
    ],
    billed: [
      { machineId: "a", at: sv("2026-10-12 00:00"), amountCents: 100000 },
      { machineId: null, at: sv("2026-10-12 00:00"), amountCents: -5000 },
      // 1 Jan 2027 local time is the next year.
      { machineId: "a", at: sv("2027-01-01 00:00"), amountCents: 77777 },
    ],
    expenses: [
      { machineId: "a", paidAt: sv("2026-10-16 11:00"), amountCents: 1500, linked: false },
      { machineId: "a", paidAt: sv("2026-10-13 10:00"), amountCents: 13600, linked: true },
      { machineId: null, paidAt: sv("2026-05-01 10:00"), amountCents: 2000, linked: false },
    ],
  };

  it("adds expenses and income per machine in the org's time zone", () => {
    const s = yearSummary(inputs, 2026, TZ);
    const a = s.machines.find((m) => m.machineId === "a")!;
    expect(a).toMatchObject({
      serviceCents: 4500,
      repairCents: 6000,
      partsCents: 10202,
      fuelCents: 13200,
      otherCents: 1500,
      fuelLiters: 208.5,
      expenseCents: 35402,
      billedCents: 100000,
      manualIncomeCents: 265000,
      incomeCents: 365000,
      marginCents: 329598,
      services: 1,
      repairs: 1,
      missingCosts: 1,
    });
  });

  it("counts what has no cost, and keeps machine-less bill lines in the total only", () => {
    const s = yearSummary(inputs, 2026, TZ);
    expect(s.machines.find((m) => m.machineId === "b")).toMatchObject({ expenseCents: 0, incomeCents: 0, missingCosts: 1 });
    expect(s.unassignedBilledCents).toBe(-5000);
    expect(s.totals.incomeCents).toBe(360000);
    expect(s.generalCents).toBe(2000);
    expect(s.totals.expenseCents).toBe(35402 + 2000);
    expect(s.totals.marginCents).toBe(360000 - 35402 - 2000);
    expect(s.machines[0]!.machineId).toBe("b"); // lowest margin first
  });
});

describe("repair downtime", () => {
  const H = 3_600_000;
  const stop = { startedAt: sv("2026-10-12 09:00"), endedAt: sv("2026-10-14 17:00"), reasonCode: "repair" };

  it("counts the time an order for the machine was pending during the stop", () => {
    const d = repairDowntime(stop, [{ orderedAt: sv("2026-10-12 11:00"), receivedAt: sv("2026-10-13 10:00"), status: "received" }], 0);
    expect(d).toEqual({ totalMs: 56 * H, waitingMs: 23 * H, workMs: 33 * H, ongoing: false });
  });

  it("merges overlapping orders, clips them to the stop and skips cancelled ones", () => {
    const d = repairDowntime(
      stop,
      [
        { orderedAt: sv("2026-10-11 09:00"), receivedAt: sv("2026-10-12 21:00"), status: "received" },
        { orderedAt: sv("2026-10-12 20:00"), receivedAt: sv("2026-10-13 09:00"), status: "received" },
        { orderedAt: sv("2026-10-13 09:00"), receivedAt: null, status: "cancelled" },
      ],
      0,
    );
    expect(d.waitingMs).toBe(24 * H);
  });

  it("counts a pending order and an open stop up to now", () => {
    const now = sv("2026-10-13 09:00");
    const d = repairDowntime({ ...stop, endedAt: null }, [{ orderedAt: sv("2026-10-12 21:00"), receivedAt: null, status: "ordered" }], now);
    expect(d).toEqual({ totalMs: 24 * H, waitingMs: 12 * H, workMs: 12 * H, ongoing: true });
  });

  it("counts a stop reported as waiting for parts whole", () => {
    expect(repairDowntime({ ...stop, reasonCode: "parts" }, [], 0).waitingMs).toBe(56 * H);
  });
});

describe("supplier lead times", () => {
  it("averages received orders per supplier, slowest first", () => {
    expect(
      supplierLeadTimes([
        { supplier: "Norte", orderedAt: sv("2026-08-20 10:00"), receivedAt: sv("2026-08-25 10:00") },
        { supplier: "Norte ", orderedAt: sv("2026-09-01 10:00"), receivedAt: sv("2026-09-04 10:00") },
        { supplier: "Centro", orderedAt: sv("2026-10-12 10:00"), receivedAt: sv("2026-10-13 10:00") },
        { supplier: "Centro", orderedAt: sv("2026-10-20 10:00"), receivedAt: null },
        { supplier: null, orderedAt: 0, receivedAt: 1 },
      ]),
    ).toEqual([
      { supplier: "Norte", orders: 2, avgDays: 4 },
      { supplier: "Centro", orders: 1, avgDays: 1 },
    ]);
  });
});
