import { describe, expect, it } from "vitest";
import { billableDaysInMonth, billableIntervals, onRentWindow } from "../src/calendar";
import { assessDowntime } from "../src/downtime";
import { priceMinutes, tierDefs } from "../src/pricing";
import { roundElapsed, roundMetered } from "../src/rounding";
import { PolicySchema } from "../src/schema";
import { dayMinutes } from "../src/time";
import { allowanceHours, baseHourlyCents, meterUsage } from "../src/usage";
import { policy, repair, sv, TZ } from "./helpers";

const t = (s: string) => Date.parse(sv(s));
const OCT = { start: t("2026-10-01 00:00"), end: t("2026-11-01 00:00") };
const monSat = { tz: TZ, billableWeekdays: [1, 2, 3, 4, 5, 6], holidays: new Set<string>() };

describe("step 1: resolve the period", () => {
  it("clips on/off-rent to the period and treats open contracts as running", () => {
    const w = onRentWindow({ machineId: "m", onRentAt: sv("2026-09-20 08:00"), offRentAt: null }, OCT);
    expect(w).toEqual(OCT);
  });
  it("returns null when the machine is not on rent in the period", () => {
    expect(onRentWindow({ machineId: "m", onRentAt: sv("2026-11-03 08:00"), offRentAt: null }, OCT)).toBeNull();
  });
});

describe("step 2: billable calendar", () => {
  it("drops Sundays and holidays", () => {
    // Mon Oct 5 → Mon Oct 12: 7 calendar days, Sunday 11 dropped.
    const window = { start: t("2026-10-05 00:00"), end: t("2026-10-12 00:00") };
    expect(dayMinutes(billableIntervals(window, monSat), TZ)).toBe(6 * 1440);
    const withHoliday = { ...monSat, holidays: new Set(["2026-10-07"]) };
    expect(dayMinutes(billableIntervals(window, withHoliday), TZ)).toBe(5 * 1440);
  });
  it("counts billable days in a calendar month", () => {
    // October 2026 has four Sundays.
    expect(billableDaysInMonth(t("2026-10-15 00:00"), monSat)).toBe(27);
  });
});

describe("step 3: downtime assessment", () => {
  const rules = PolicySchema.parse(policy()).downtime;
  const end = OCT.end;
  it("credits confirmed repairs over the grace period", () => {
    expect(assessDowntime(repair("e", "2026-10-06 08:00", "2026-10-06 18:00"), rules, end).status).toBe("credited");
  });
  it("applies the grace threshold to the whole event", () => {
    expect(assessDowntime(repair("e", "2026-10-06 08:00", "2026-10-06 12:00"), rules, end).status).toBe("under_grace");
  });
  it("deducts grace in deductible mode", () => {
    const deductible = { ...rules, graceMode: "deductible" as const };
    const a = assessDowntime(repair("e", "2026-10-06 08:00", "2026-10-06 18:00"), deductible, end);
    expect(a.credit).toEqual({ start: t("2026-10-06 12:00"), end: t("2026-10-06 18:00") });
  });
  it("does not credit non-credited reasons, pending or disputed events", () => {
    const e = repair("e", "2026-10-06 08:00", "2026-10-07 08:00");
    expect(assessDowntime({ ...e, reasonCode: "customer_damage" }, rules, end).status).toBe("not_credited_reason");
    expect(assessDowntime({ ...e, reasonCode: "volcano" }, rules, end).status).toBe("unknown_reason");
    expect(assessDowntime({ ...e, customerStatus: "pending" }, rules, end).status).toBe("pending_confirmation");
    expect(assessDowntime({ ...e, customerStatus: "disputed" }, rules, end).status).toBe("disputed");
    const noConfirm = { ...rules, requireCustomerConfirmation: false };
    expect(assessDowntime({ ...e, customerStatus: "pending" }, noConfirm, end).status).toBe("credited");
  });
  it("runs open events to the end of the period", () => {
    const a = assessDowntime(repair("e", "2026-10-30 08:00", null), rules, end);
    expect(a.open).toBe(true);
    expect(a.credit?.end).toBe(end);
  });
});

describe("step 4: rounding", () => {
  it.each([
    ["prorate", 1000, 1000],
    ["half_day_up", 1000, 1440],
    ["half_day_up", 700, 720],
    ["full_day_up", 1441, 2880],
    ["nearest_hour", 89, 60],
    ["nearest_hour", 90, 120],
  ] as const)("%s(%i) = %i", (rule, m, expected) => {
    expect(roundElapsed(m, rule)).toBe(expected);
  });
  it("rounds metered time to whole hours for day-based rules", () => {
    expect(roundMetered(61, "half_day_up")).toBe(120);
  });
});

describe("step 5: pricing", () => {
  const d = 1440;
  const defs = tierDefs({ day: 10_000, week: 50_000, month: 150_000 }, 7, 28);
  it("fills weeks then days", () => {
    expect(priceMinutes(9 * d, defs, true).amountCents).toBe(70_000);
  });
  it("caps days at the week price", () => {
    expect(priceMinutes(6 * d, defs, true)).toMatchObject({ amountCents: 50_000, tiers: [{ tier: "week", capped: true }] });
  });
  it("caps weeks at the month price", () => {
    expect(priceMinutes(25 * d, defs, true).amountCents).toBe(150_000);
  });
  it("does not cap with the cascade off", () => {
    expect(priceMinutes(6 * d, defs, false).amountCents).toBe(60_000);
  });
  it("prices fractions of the shortest tier proportionally", () => {
    expect(priceMinutes(2.5 * d, tierDefs({ day: 10_000 }, 6, 24), false).amountCents).toBe(25_000);
  });
  it("never uses a tier that is worse than skipping it", () => {
    const silly = tierDefs({ day: 10_000, week: 90_000 }, 6, 24);
    expect(priceMinutes(6 * d, silly, true).amountCents).toBe(60_000);
  });
});

describe("step 6: usage", () => {
  const readings = [
    { machineId: "m", readAt: sv("2026-09-30 17:00"), hourMeter: 990 },
    { machineId: "m", readAt: sv("2026-10-10 17:00"), hourMeter: 1050 },
    { machineId: "m", readAt: sv("2026-11-03 17:00"), hourMeter: 1200 },
  ];
  it("uses the last reading before the window as the baseline", () => {
    expect(meterUsage(readings, OCT)).toMatchObject({ ok: true, hours: 60 });
  });
  it("reports missing readings", () => {
    expect(meterUsage(readings.slice(2), OCT)).toEqual({ ok: false, reason: "missing" });
  });
  it("reports a meter going backwards", () => {
    const back = [readings[0]!, { ...readings[1]!, hourMeter: 900 }];
    expect(meterUsage(back, OCT)).toEqual({ ok: false, reason: "decreased" });
  });
  it("starts a new baseline at a meter_reset and adds hours on both sides", () => {
    expect(
      meterUsage(
        [
          { machineId: "m", readAt: sv("2026-10-05 07:00"), hourMeter: 5000 },
          { machineId: "m", readAt: sv("2026-10-06 12:00"), hourMeter: 5010 },
          { machineId: "m", readAt: sv("2026-10-06 12:05"), hourMeter: 0, kind: "meter_reset" },
          { machineId: "m", readAt: sv("2026-10-07 17:00"), hourMeter: 8 },
        ],
        OCT,
      ),
    ).toEqual({
      ok: true,
      hours: 18,
      spans: [
        { from: 5000, to: 5010 },
        { from: 0, to: 8 },
      ],
    });
  });
  it("computes the allowance from billed tiers", () => {
    const limits = { hoursPerDay: 8, hoursPerWeek: 40, hoursPerMonth: 160, overtimeMultiplier: 1.5 };
    const tiers = priceMinutes(9 * 1440, tierDefs({ day: 10_000, week: 50_000 }, 7, 28), true).tiers;
    expect(allowanceHours(tiers, limits)).toBe(40 + 16);
    expect(baseHourlyCents({ day: 16_000 }, limits)).toBe(2_000);
  });
});
