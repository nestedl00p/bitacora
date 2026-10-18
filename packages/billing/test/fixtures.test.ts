import { describe, expect, it } from "vitest";
import { type BillingInputRaw, type BillingResult, calculate } from "../src/index";
import { input, NOV, OCT, policy, repair, sv } from "./helpers";

// October 2026: Thu 1, Sundays 4/11/18/25. Policies default to Mon–Sat, 4 h grace,
// half-day rounding, 1-day minimum, 13% IVA added on top.

const amounts = (r: BillingResult) => r.lines.map((l) => [l.code, l.amountCents]);

async function golden(name: string, raw: BillingInputRaw): Promise<BillingResult> {
  const result = calculate(raw);
  await expect(JSON.stringify({ input: raw, result }, null, 2) + "\n").toMatchFileSnapshot(`./golden/${name}.json`);
  return result;
}

const bestRate = (over = {}) => policy({ rates: { day: 15_000, week: 75_000, month: 240_000 }, cascade: true, ...over });

describe("golden fixtures", () => {
  it("daily with no downtime", async () => {
    // Mon Oct 5 → Sun Oct 11: six billable days at $100.
    const r = await golden("01-daily-no-downtime", input());
    expect(amounts(r)).toEqual([["rental", 60_000]]);
    expect(r).toMatchObject({ subtotalCents: 60_000, taxCents: 7_800, totalCents: 67_800, warnings: [] });
  });

  it("daily with partial days rounds up to half days", async () => {
    // Mon 08:00 → Wed 17:00 = 16 h + 24 h + 17 h = 2.375 days → 2.5 days.
    const r = await golden(
      "02-daily-partial-days",
      input({ machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 08:00"), offRentAt: sv("2026-10-07 17:00") }] }),
    );
    expect(r.lines[0]).toMatchObject({ quantity: 2.5, amountCents: 25_000 });
  });

  it("daily with a 2-day repair", async () => {
    const r = await golden("03-daily-2-day-repair", input({ downtime: [repair("e1", "2026-10-06 00:00", "2026-10-08 00:00")] }));
    expect(amounts(r)).toEqual([
      ["rental", 60_000],
      ["downtime_credit", -20_000],
    ]);
    expect(r.lines[1]!.explanation_es).toBe("Crédito Retro 3: 2 días por reparación (6–7 oct)");
    expect(r.totalCents).toBe(45_200);
  });

  it("downtime under the grace period earns no credit but is explained", async () => {
    const r = await golden("04-downtime-under-grace", input({ downtime: [repair("e1", "2026-10-06 09:00", "2026-10-06 12:00")] }));
    expect(amounts(r)).toEqual([
      ["rental", 60_000],
      ["downtime_info", 0],
    ]);
    expect(r.lines[1]!.explanation_es).toContain("dentro de la gracia de 4 h");
  });

  it("customer-damage downtime earns no credit", async () => {
    const r = await golden(
      "05-customer-damage",
      input({ downtime: [repair("e1", "2026-10-06 00:00", "2026-10-08 00:00", { reasonCode: "customer_damage" })] }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 60_000],
      ["downtime_info", 0],
    ]);
    expect(r.lines[1]!.explanation_es).toContain("daño del cliente");
  });

  it("9 days with cascade: week + 2 days", async () => {
    const allWeek = [0, 1, 2, 3, 4, 5, 6];
    const r = await golden(
      "06-cascade-week-plus-days",
      input({
        policy: policy({ rates: { day: 10_000, week: 50_000 }, cascade: true, billableWeekdays: allWeek }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-14 00:00") }],
      }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 50_000],
      ["rental", 20_000],
    ]);
  });

  it("9 days with cascade: remainder capped at the week price", async () => {
    const allWeek = [0, 1, 2, 3, 4, 5, 6];
    const r = await golden(
      "07-cascade-capped",
      input({
        policy: policy({ rates: { day: 30_000, week: 50_000 }, cascade: true, billableWeekdays: allWeek }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-14 00:00") }],
      }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 50_000],
      ["rental", 50_000],
    ]);
    expect(r.lines[1]!.explanation_es).toContain("2 días cobrados como 1 semana");
  });

  it("hour-based shift with overtime", async () => {
    // 3 days at $150 = $450, 24 h included; meter shows 30 h → 6 h overtime at $18.75 × 1.5 = $28.13/h.
    const r = await golden(
      "08-overtime",
      input({
        policy: bestRate({ usage: { hoursPerDay: 8, hoursPerWeek: 40, hoursPerMonth: 160, overtimeMultiplier: 1.5 } }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-08 00:00") }],
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 1000 },
          { machineId: "m1", readAt: sv("2026-10-07 18:00"), hourMeter: 1030 },
        ],
      }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 45_000],
      ["overtime", 16_878],
    ]);
    expect(r.lines[1]).toMatchObject({ quantity: 6, unitPriceCents: 2_813 });
    expect(r).toMatchObject({ subtotalCents: 61_878, taxCents: 8_044, totalCents: 69_922 });
  });

  it("hourly meter billing", async () => {
    const r = await golden(
      "09-hourly-meter",
      input({
        policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" }),
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 1000 },
          { machineId: "m1", readAt: sv("2026-10-10 18:00"), hourMeter: 1012.5 },
        ],
      }),
    );
    expect(amounts(r)).toEqual([["usage", 31_250]]);
  });

  it("hour-based contract fed by daily start/end pairs", async () => {
    const r = await golden(
      "15-hourly-daily-pairs",
      input({
        policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-08 00:00") }],
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 1000, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-05 17:00"), hourMeter: 1008, kind: "shift_end" },
          { machineId: "m1", readAt: sv("2026-10-06 07:00"), hourMeter: 1008, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-06 17:00"), hourMeter: 1016, kind: "shift_end" },
          { machineId: "m1", readAt: sv("2026-10-07 07:00"), hourMeter: 1016, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-07 17:00"), hourMeter: 1024, kind: "shift_end" },
        ],
      }),
    );
    expect(amounts(r)).toEqual([["usage", 60_000]]);
    expect(r.lines[0]!.explanation_es).toContain("1000 → 1024");
  });

  it("hour-based contract includes hours the machine ran off-shift", async () => {
    const r = await golden(
      "16-hourly-off-shift-gap",
      input({
        policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-07 00:00") }],
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 1000, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-05 17:00"), hourMeter: 1008, kind: "shift_end" },
          { machineId: "m1", readAt: sv("2026-10-06 07:00"), hourMeter: 1012, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-06 17:00"), hourMeter: 1020, kind: "shift_end" },
        ],
      }),
    );
    expect(amounts(r)).toEqual([["usage", 50_000]]);
    expect(r.lines[0]!.quantity).toBe(20);
  });

  it("hour-based contract with a meter_reset mid-period", async () => {
    const r = await golden(
      "17-hourly-meter-reset",
      input({
        policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-08 00:00") }],
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 07:00"), hourMeter: 5000, kind: "shift_start" },
          { machineId: "m1", readAt: sv("2026-10-06 12:00"), hourMeter: 5010, kind: "shift_end" },
          { machineId: "m1", readAt: sv("2026-10-06 12:05"), hourMeter: 0, kind: "meter_reset" },
          { machineId: "m1", readAt: sv("2026-10-07 17:00"), hourMeter: 8, kind: "shift_end" },
        ],
      }),
    );
    expect(amounts(r)).toEqual([["usage", 45_000]]);
    expect(r.lines[0]!.explanation_es).toContain("5000 → 5010, 0 → 8");
  });

  it("minimum charge on a short daily rental", async () => {
    // 4 hours → 0.5 day after rounding ($50); minimum 1 day tops it up by $50.
    const r = await golden(
      "10-minimum-charge",
      input({ machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 08:00"), offRentAt: sv("2026-10-05 12:00") }] }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 5_000],
      ["minimum", 5_000],
    ]);
  });

  it("minimum charge on an hourly rental", async () => {
    const r = await golden(
      "11-minimum-hourly",
      input({
        policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" }),
        machines: [{ machineId: "m1", name: "Compactadora", onRentAt: sv("2026-10-05 08:00"), offRentAt: sv("2026-10-05 17:00") }],
        readings: [
          { machineId: "m1", readAt: sv("2026-10-05 08:00"), hourMeter: 500 },
          { machineId: "m1", readAt: sv("2026-10-05 17:00"), hourMeter: 502.5 },
        ],
      }),
    );
    expect(amounts(r)).toEqual([
      ["usage", 6_250],
      ["minimum", 3_750],
    ]);
  });

  it("contract spanning a month boundary", async () => {
    // Mon Oct 26 → Thu Nov 5. October: 6 billable days = 1 week. November: Nov 2–4 = 3 days.
    const machines = [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-26 00:00"), offRentAt: sv("2026-11-05 00:00") }];
    const oct = await golden("12-month-boundary-oct", input({ policy: bestRate(), machines }));
    const nov = await golden("12-month-boundary-nov", input({ policy: bestRate(), machines, period: NOV }));
    expect(amounts(oct)).toEqual([["rental", 75_000]]);
    expect(amounts(nov)).toEqual([["rental", 45_000]]);
  });

  it("downtime spanning two billing periods", async () => {
    // Repair Fri Oct 30 → Tue Nov 3: Oct 30–31 credited in October; Nov 1 is Sunday, Nov 2 credited in November.
    const machines = [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-01 00:00"), offRentAt: null }];
    const downtime = [repair("e1", "2026-10-30 00:00", "2026-11-03 00:00")];
    const oct = await golden("13-downtime-across-periods-oct", input({ machines, downtime }));
    const nov = await golden("13-downtime-across-periods-nov", input({ machines, downtime, period: NOV }));
    expect(amounts(oct)).toEqual([
      ["rental", 270_000],
      ["downtime_credit", -20_000],
    ]);
    expect(amounts(nov)).toEqual([
      ["rental", 250_000],
      ["downtime_credit", -10_000],
    ]);
  });

  it("machine swapped mid-contract keeps the cascade", async () => {
    // Retro 3 Oct 5–7, swapped for Retro 5 Oct 8–12: 7 billable days = 1 week + 1 day.
    const machines = [
      { machineId: "m1", name: "Retro 3", slot: "s1", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-08 00:00") },
      { machineId: "m2", name: "Retro 5", slot: "s1", onRentAt: sv("2026-10-08 00:00"), offRentAt: sv("2026-10-13 00:00") },
    ];
    const r = await golden("14-machine-swap", input({ policy: bestRate(), machines }));
    expect(amounts(r)).toEqual([
      ["rental", 75_000],
      ["rental", 15_000],
    ]);
    expect(r.lines[0]!.explanation_es).toContain("Retro 3 → Retro 5");

    const unslotted = calculate(input({ policy: bestRate(), machines: machines.map(({ slot: _, ...m }) => m) }));
    expect(unslotted.subtotalCents).toBe(45_000 + 60_000);
  });
});

describe("engine behaviour", () => {
  it("warns about pending, disputed and open downtime without crediting it", () => {
    const r = calculate(
      input({
        downtime: [
          repair("p", "2026-10-06 00:00", "2026-10-07 00:00", { customerStatus: "pending" }),
          repair("d", "2026-10-08 00:00", "2026-10-09 00:00", { customerStatus: "disputed" }),
        ],
      }),
    );
    expect(r.subtotalCents).toBe(60_000);
    expect(r.warnings.map((w) => w.code)).toEqual(["DOWNTIME_PENDING_CONFIRMATION", "DOWNTIME_DISPUTED"]);
  });

  it("credits an open event up to the end of the period and warns", () => {
    const machines = [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-01 00:00"), offRentAt: null }];
    const r = calculate(input({ machines, downtime: [repair("o", "2026-10-29 00:00", null)] }));
    expect(amounts(r)).toEqual([
      ["rental", 270_000],
      ["downtime_credit", -30_000],
    ]);
    expect(r.warnings.map((w) => w.code)).toEqual(["DOWNTIME_OPEN"]);
  });

  it("explains credited downtime that rounding absorbs", () => {
    // 5 h repair on a 6-day rental: 5.79 days rounds back up to 6.
    const r = calculate(input({ downtime: [repair("e", "2026-10-06 08:00", "2026-10-06 13:00")] }));
    expect(amounts(r)).toEqual([
      ["rental", 60_000],
      ["downtime_info", 0],
    ]);
    expect(r.lines[1]!.explanation_es).toContain("redondeo");
  });

  it("more credited downtime never raises the bill, even without the cascade", () => {
    // Found by the property tests. Day $150 + hour $25, no cascade: 2 days 23 h prices greedily
    // at $875, above 3 days ($450). A 1-day repair bills 3 days; adding a 1-hour repair must not
    // push the bill up — it is charged at the cheapest time between net and gross (3 days).
    const raw = input({
      policy: policy({
        rates: { day: 15_000, hour: 2_500 },
        rounding: "prorate",
        billableWeekdays: [0, 1, 2, 3, 4, 5, 6],
        downtime: { graceHours: 0 },
      }),
      machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-09 00:00") }],
      downtime: [repair("a", "2026-10-06 00:00", "2026-10-07 00:00")],
    });
    const oneEvent = calculate(raw);
    const twoEvents = calculate({ ...raw, downtime: [...raw.downtime!, repair("b", "2026-10-08 10:00", "2026-10-08 11:00")] });
    expect(oneEvent.subtotalCents).toBe(45_000);
    expect(twoEvents.subtotalCents).toBe(45_000);
    expect(twoEvents.warnings.map((w) => w.code)).toEqual(["CREDIT_PRICE_LIMITED"]);
  });

  it("credits downtime on top of the minimum charge", () => {
    // 12 h rental (0.5 day, $50) topped up to the 1-day minimum; 6 h repair credits 0.25 day.
    const r = calculate(
      input({
        policy: policy({ rounding: "prorate" }),
        machines: [{ machineId: "m1", name: "Retro 3", onRentAt: sv("2026-10-05 08:00"), offRentAt: sv("2026-10-05 20:00") }],
        downtime: [repair("e", "2026-10-05 08:00", "2026-10-05 14:00")],
      }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 5_000],
      ["minimum", 5_000],
      ["downtime_credit", -2_500],
    ]);
  });

  it("skips holidays", () => {
    expect(calculate(input({ holidays: ["2026-10-07"] })).subtotalCents).toBe(50_000);
  });

  it("applies contract rate overrides", () => {
    const machines = [{ machineId: "m1", onRentAt: sv("2026-10-05 00:00"), offRentAt: sv("2026-10-11 00:00"), rateOverrides: { day: 8_000 } }];
    expect(calculate(input({ machines })).subtotalCents).toBe(48_000);
  });

  it("uses a machine's category policy over the contract policy", () => {
    const machines = [
      {
        machineId: "m1",
        onRentAt: sv("2026-10-05 00:00"),
        offRentAt: sv("2026-10-11 00:00"),
        policy: policy({ rates: { day: 20_000 }, billableWeekdays: [1, 2, 3, 4, 5] }),
      },
    ];
    expect(calculate(input({ machines })).subtotalCents).toBe(100_000);
  });

  it("extracts tax when prices include IVA", () => {
    const r = calculate(input({ policy: policy({ tax: { ratePct: 13, pricesIncludeTax: true } }) }));
    expect(r).toMatchObject({ totalCents: 60_000, subtotalCents: 53_097, taxCents: 6_903 });
  });

  it("bills extras and adjustments", () => {
    const r = calculate(
      input({
        policy: policy({
          extras: [
            { code: "delivery", label: "Entrega", unit: "flat", priceCents: 5_000 },
            { code: "operator", label: "Operador", unit: "per_day", priceCents: 4_000 },
          ],
        }),
        downtime: [repair("e", "2026-10-06 00:00", "2026-10-07 00:00")],
        extras: [
          { id: "x1", code: "delivery", at: sv("2026-10-05 07:00") },
          { id: "x2", code: "operator", machineId: "m1" },
          { id: "x3", code: "pickup", at: sv("2026-11-02 07:00"), unit: "flat", unitPriceCents: 5_000 },
          { id: "x4", code: "mystery" },
        ],
        adjustments: [{ id: "a1", amountCents: -2_500, reason: "Descuento por cliente frecuente" }],
      }),
    );
    expect(amounts(r)).toEqual([
      ["rental", 60_000],
      ["downtime_credit", -10_000],
      ["extra", 5_000],
      ["extra", 20_000],
      ["adjustment", -2_500],
    ]);
    expect(r.lines[3]!.explanation_es).toBe("Operador: 5 días × $40.00/día");
    expect(r.warnings.map((w) => w.code)).toEqual(["UNKNOWN_EXTRA"]);
  });

  it("never returns a negative total", () => {
    const r = calculate(input({ adjustments: [{ id: "a", amountCents: -100_000, reason: "Error" }] }));
    expect(r.totalCents).toBe(0);
    expect(r.warnings.map((w) => w.code)).toEqual(["NEGATIVE_TOTAL_CLAMPED"]);
  });

  it("warns about missing hour readings", () => {
    const r = calculate(input({ policy: policy({ rates: { hour: 2_500 }, minimum: { unit: "hour", value: 0 } }) }));
    expect(r.lines).toEqual([]);
    expect(r.warnings.map((w) => w.code)).toEqual(["MISSING_READINGS"]);
  });

  it("ignores downtime for machines not on the contract", () => {
    const r = calculate(input({ downtime: [repair("x", "2026-10-06 00:00", "2026-10-08 00:00", { machineId: "zz" })] }));
    expect(r.subtotalCents).toBe(60_000);
    expect(r.warnings.map((w) => w.code)).toEqual(["DOWNTIME_UNKNOWN_MACHINE"]);
  });

  it("rejects invalid input", () => {
    expect(() => calculate(input({ timezone: "Mars/Olympus" }))).toThrow();
    expect(() => calculate(input({ policy: policy({ rates: {} }) }))).toThrow();
    expect(() => calculate(input({ period: { start: OCT.end, end: OCT.start } }))).toThrow();
  });

  it("is deterministic", () => {
    const raw = input({ downtime: [repair("e1", "2026-10-06 00:00", "2026-10-08 00:00")] });
    expect(calculate(raw)).toEqual(calculate(structuredClone(raw)));
  });
});
