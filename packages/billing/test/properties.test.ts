import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { type BillingInputRaw, calculate, type PolicyInput } from "../src/index";
import { OCT, TZ } from "./helpers";

const HOUR = 3_600_000;
const octStart = Date.parse(OCT.start);
const iso = (ms: number) => new Date(ms).toISOString();

const cents = fc.integer({ min: 100, max: 500_000 });

const policyArb = (opts: { cascade?: boolean; withHour?: boolean } = {}) =>
  fc.record({
    day: cents,
    week: fc.option(cents, { nil: undefined }),
    month: fc.option(cents, { nil: undefined }),
    hour: opts.withHour === false ? fc.constant(undefined) : fc.option(cents, { nil: undefined }),
    cascade: opts.cascade === undefined ? fc.boolean() : fc.constant(opts.cascade),
    monthDefinition: fc.constantFrom("calendar" as const, "28days" as const),
    rounding: fc.constantFrom("prorate" as const, "half_day_up" as const, "full_day_up" as const, "nearest_hour" as const),
    billableWeekdays: fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 7 }),
    graceHours: fc.integer({ min: 0, max: 12 }),
    graceMode: fc.constantFrom("threshold" as const, "deductible" as const),
    minimum: fc.record({ unit: fc.constantFrom("hour" as const, "day" as const), value: fc.integer({ min: 0, max: 3 }) }),
    tax: fc.record({ ratePct: fc.constantFrom(0, 13), pricesIncludeTax: fc.boolean() }),
  }).map(
    (p): PolicyInput => ({
      schemaVersion: 1,
      name: "prop",
      rates: { day: p.day, week: p.week, month: p.month, hour: p.hour },
      cascade: p.cascade,
      monthDefinition: p.monthDefinition,
      rounding: p.rounding,
      billableWeekdays: p.billableWeekdays,
      minimum: p.minimum,
      downtime: { graceHours: p.graceHours, graceMode: p.graceMode },
      tax: p.tax,
    }),
  );

/** Rental of 1 h to 45 days starting somewhere in October (may run past the period end). */
const rentalArb = fc.record({ startH: fc.integer({ min: 0, max: 30 * 24 }), lengthH: fc.integer({ min: 1, max: 45 * 24 }) });

const eventsArb = fc.array(
  fc.record({ startH: fc.integer({ min: -48, max: 31 * 24 }), lengthH: fc.integer({ min: 1, max: 10 * 24 }) }),
  { maxLength: 4 },
);

function build(policy: PolicyInput, rental: { startH: number; lengthH: number }, events: { startH: number; lengthH: number }[]): BillingInputRaw {
  const on = octStart + rental.startH * HOUR;
  return {
    contractId: "p",
    policy,
    machines: [{ machineId: "m1", onRentAt: iso(on), offRentAt: iso(on + rental.lengthH * HOUR) }],
    downtime: events.map((e, i) => ({
      id: `e${i}`,
      machineId: "m1",
      startedAt: iso(on + e.startH * HOUR),
      endedAt: iso(on + (e.startH + e.lengthH) * HOUR),
      reasonCode: "repair",
      customerStatus: "confirmed" as const,
    })),
    period: OCT,
    timezone: TZ,
  };
}

const runs = { numRuns: 400 };

// Hundreds of full engine runs per property; generous timeout for slow or busy machines.
vi.setConfig({ testTimeout: 120_000 });

describe("billing properties", () => {
  it("total is never negative, even with large negative adjustments", () => {
    fc.assert(
      fc.property(policyArb(), rentalArb, eventsArb, fc.integer({ min: -1_000_000, max: 100_000 }), (policy, rental, events, adj) => {
        const raw = { ...build(policy, rental, events), adjustments: [{ id: "a", amountCents: adj, reason: "x" }] };
        const r = calculate(raw);
        expect(r.totalCents).toBeGreaterThanOrEqual(0);
        expect(r.subtotalCents + r.taxCents).toBe(r.totalCents);
      }),
      runs,
    );
  });

  it("adding credited downtime never increases the total", () => {
    fc.assert(
      fc.property(policyArb(), rentalArb, eventsArb, (policy, rental, events) => {
        const without = calculate(build(policy, rental, []));
        const withDowntime = calculate(build(policy, rental, events));
        expect(withDowntime.totalCents).toBeLessThanOrEqual(without.totalCents);
      }),
      runs,
    );
  });

  it("each extra credited event never increases the total", () => {
    fc.assert(
      fc.property(policyArb(), rentalArb, eventsArb, (policy, rental, events) => {
        let previous = Number.POSITIVE_INFINITY;
        for (let k = 0; k <= events.length; k++) {
          const total = calculate(build(policy, rental, events.slice(0, k))).totalCents;
          expect(total).toBeLessThanOrEqual(previous);
          previous = total;
        }
      }),
      { numRuns: 150 },
    );
  });

  it("the cascade never charges more than pure daily pricing", () => {
    fc.assert(
      fc.property(policyArb({ cascade: true, withHour: false }), rentalArb, eventsArb, (policy, rental, events) => {
        const daily: PolicyInput = { ...policy, rates: { day: policy.rates.day }, cascade: false };
        const cascaded = calculate(build(policy, rental, events));
        const pureDaily = calculate(build(daily, rental, events));
        expect(cascaded.totalCents).toBeLessThanOrEqual(pureDaily.totalCents);
      }),
      runs,
    );
  });

  it("every line has an integer amount and explanations in both languages", () => {
    fc.assert(
      fc.property(policyArb(), rentalArb, eventsArb, (policy, rental, events) => {
        for (const l of calculate(build(policy, rental, events)).lines) {
          expect(Number.isInteger(l.amountCents)).toBe(true);
          expect(l.explanation_es.length).toBeGreaterThan(0);
          expect(l.explanation_en.length).toBeGreaterThan(0);
        }
      }),
      runs,
    );
  });
});
