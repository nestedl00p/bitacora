import type { Policy, UsageReading } from "./schema";
import type { PricedTier, Tier } from "./pricing";
import { type Interval, toMs } from "./time";

export type MeterUsage =
  | { ok: true; hours: number; spans: { from: number; to: number }[] }
  | { ok: false; reason: "missing" | "decreased" };

interface Point {
  t: number;
  h: number;
  reset: boolean;
}

/** Groups readings into meter lifetimes: a meter_reset starts a new group (the new meter's baseline). */
function segments(readings: Point[]): { t: number; h: number }[][] {
  const out: { t: number; h: number }[][] = [[]];
  for (const r of readings) {
    if (r.reset && out.at(-1)!.length > 0) out.push([]);
    out.at(-1)!.push({ t: r.t, h: r.h });
  }
  return out.filter((s) => s.length > 0);
}

function segmentUsage(sorted: { t: number; h: number }[], window: Interval): MeterUsage {
  const inPlay = sorted.filter((r) => r.t <= window.end);
  const before = inPlay.filter((r) => r.t <= window.start).at(-1);
  const baseline = before ?? inPlay.find((r) => r.t > window.start);
  const last = inPlay.at(-1);
  if (!baseline || !last || last.t <= baseline.t) return { ok: false, reason: "missing" };
  if (last.h < baseline.h) return { ok: false, reason: "decreased" };
  return { ok: true, hours: last.h - baseline.h, spans: [{ from: baseline.h, to: last.h }] };
}

/**
 * Hour-meter usage inside a window: the last reading at or before the window end, minus the
 * last reading at or before the window start (or the first reading inside the window when
 * there is none before it). A meter_reset starts a new baseline; hours on either side are
 * added, and a drop at the reset is not a decrease.
 */
export function meterUsage(readings: UsageReading[], window: Interval): MeterUsage {
  const sorted = readings
    .map((r) => ({ t: toMs(r.readAt), h: r.hourMeter, reset: r.kind === "meter_reset" }))
    .filter((r) => r.t <= window.end)
    .sort((a, b) => a.t - b.t);
  const spans: { from: number; to: number }[] = [];
  let hours = 0;
  let decreased = false;
  for (const seg of segments(sorted)) {
    const u = segmentUsage(seg, window);
    if (u.ok) {
      hours += u.hours;
      spans.push(...u.spans);
    } else if (u.reason === "decreased") {
      decreased = true;
    }
  }
  if (decreased) return { ok: false, reason: "decreased" };
  if (spans.length === 0) return { ok: false, reason: "missing" };
  return { ok: true, hours, spans };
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
