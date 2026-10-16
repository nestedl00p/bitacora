import type { Rates } from "./schema";
import { roundCents } from "./time";

export type Tier = "hour" | "day" | "week" | "month";

export interface TierDef {
  tier: Tier;
  /** Tier length in day-minutes. */
  minutes: number;
  priceCents: number;
}

export interface PricedTier {
  tier: Tier;
  units: number;
  unitPriceCents: number;
  amountCents: number;
  /** True when a cheaper remainder was replaced by one unit of this tier. */
  capped: boolean;
  /** Billable minutes this entry pays for. */
  coveredMinutes: number;
}

export interface PriceResult {
  tiers: PricedTier[];
  amountCents: number;
}

/**
 * Available tiers, longest first. `weekDays` and `monthDays` are measured in billable days,
 * so with Mon–Sat billing a week is 6 billable days.
 */
export function tierDefs(rates: Rates, weekDays: number, monthDays: number): TierDef[] {
  const lengths: Record<Tier, number> = {
    month: monthDays * 1440,
    week: weekDays * 1440,
    day: 1440,
    hour: 60,
  };
  return (["month", "week", "day", "hour"] as const)
    .filter((t) => (rates[t] ?? 0) > 0 && lengths[t] > 0)
    .map((t) => ({ tier: t, minutes: lengths[t], priceCents: rates[t]! }));
}

const sum = (tiers: PricedTier[]) => tiers.reduce((s, t) => s + t.amountCents, 0);

/**
 * Step 5 — price billable minutes. Fills the longest tier first, then recurses on the remainder.
 * With the cascade on, a remainder that would cost more than one unit of the current tier is
 * charged as one more unit instead (days capped at the week price, weeks at the month price).
 * The shortest tier prices any fraction proportionally. With the cascade on, the result is
 * also never more than pricing without a longer tier.
 */
export function priceMinutes(minutes: number, defs: TierDef[], cascade: boolean): PriceResult {
  const tiers = fill(Math.max(0, minutes), defs, cascade);
  return { tiers, amountCents: sum(tiers) };
}

function fill(minutes: number, defs: TierDef[], cascade: boolean): PricedTier[] {
  const [top, ...rest] = defs;
  if (!top || minutes <= 0) return [];
  if (rest.length === 0) {
    return [
      {
        tier: top.tier,
        units: minutes / top.minutes,
        unitPriceCents: top.priceCents,
        amountCents: roundCents((minutes * top.priceCents) / top.minutes),
        capped: false,
        coveredMinutes: minutes,
      },
    ];
  }
  const whole = Math.floor(minutes / top.minutes);
  const remainder = minutes - whole * top.minutes;
  const out: PricedTier[] = [];
  if (whole > 0) {
    out.push({
      tier: top.tier,
      units: whole,
      unitPriceCents: top.priceCents,
      amountCents: whole * top.priceCents,
      capped: false,
      coveredMinutes: whole * top.minutes,
    });
  }
  const sub = fill(remainder, rest, cascade);
  if (cascade && sum(sub) > top.priceCents) {
    out.push({
      tier: top.tier,
      units: 1,
      unitPriceCents: top.priceCents,
      amountCents: top.priceCents,
      capped: true,
      coveredMinutes: remainder,
    });
  } else {
    out.push(...sub);
  }
  if (!cascade) return out;
  // Best rate: never worse than ignoring this tier (guards against a week priced above W days).
  const without = fill(minutes, rest, cascade);
  return sum(without) < sum(out) ? without : out;
}

/**
 * The cheapest price for any amount of billable time in [lo, hi], so less time never costs more.
 * Without the cascade (or with an uncapped hour tier), greedy pricing can charge 1 day + 23 hours
 * above 2 days; billing credited downtime must never raise the bill that way.
 * Every tier except the shortest is a whole number of days, so the price only drops at day
 * boundaries: checking `lo` and each whole day up to `hi` finds the minimum.
 */
export function cheapestBetween(lo: number, hi: number, defs: TierDef[], cascade: boolean): PriceResult & { minutes: number } {
  let best = { ...priceMinutes(lo, defs, cascade), minutes: lo };
  const candidates: number[] = [];
  for (let t = (Math.floor(lo / 1440) + 1) * 1440; t <= hi; t += 1440) candidates.push(t);
  if (hi > lo) candidates.push(hi);
  for (const t of candidates) {
    const p = priceMinutes(t, defs, cascade);
    if (p.amountCents < best.amountCents) best = { ...p, minutes: t };
  }
  return best;
}
