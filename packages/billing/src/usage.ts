import type { Policy, UsageReading } from "./schema.js";
import type { PricedTier, Tier } from "./pricing.js";
import { type Interval, toMs } from "./time.js";

export type MeterUsage =
  | { ok: true; hours: number; from: number; to: number }
  | { ok: false; reason: "missing" | "decreased" };

/**
 * Hour-meter usage inside a window: the last reading at or before the window end, minus the
 * last reading at or before the window start (or the first reading inside the window when
 * there is none before it).
 */
export function meterUsage(readings: UsageReading[], window: Interval): MeterUsage {
  const sorted = readings
    .map((r) => ({ t: toMs(r.readAt), h: r.hourMeter }))
    .filter((r) => r.t <= window.end)
    .sort((a, b) => a.t - b.t);
  const before = sorted.filter((r) => r.t <= window.start).at(-1);
  const baseline = before ?? sorted.find((r) => r.t > window.start);
  const last = sorted.at(-1);
  if (!baseline || !last || last.t <= baseline.t) return { ok: false, reason: "missing" };
  if (last.h < baseline.h) return { ok: false, reason: "decreased" };
  return { ok: true, hours: last.h - baseline.h, from: baseline.h, to: last.h };
}

type Limits = NonNullable<Policy["usage"]>;

const hoursPerTier = (tier: Tier, limits: Limits): number =>
  ({ month: limits.hoursPerMonth, week: limits.hoursPerWeek, day: limits.hoursPerDay, hour: 1 })[tier];

/** Step 6 — hours included in what was billed, tier by tier. */
export function allowanceHours(tiers: PricedTier[], limits: Limits): number {
  return tiers.reduce((s, t) => s + t.units * hoursPerTier(t.tier, limits), 0);
}

/** Hourly price for overtime before the multiplier: the hour rate, else derived from the shortest tier. */
export function baseHourlyCents(rates: Partial<Record<Tier, number>>, limits: Limits): number | null {
  if (rates.hour) return rates.hour;
  for (const tier of ["day", "week", "month"] as const) {
    const price = rates[tier];
    if (price) return price / hoursPerTier(tier, limits);
  }
  return null;
}
