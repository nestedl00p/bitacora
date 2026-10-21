import type { BillingResult } from "@bitacora/billing";
import { addDays, isoToLocalDate, monthBounds } from "../time";

export type Cadence = "monthly" | "semimonthly" | "weekly" | "contract_end";

export interface BillingTerms {
  cadence: Cadence;
  /** Days from issuing to the due date (0: due the day it's issued). */
  termsDays: number;
}

/** A contract's own cadence and terms, falling back to the org's. */
export function billingTerms(
  org: { billing_cadence: Cadence; payment_terms_days: number },
  contract: { billing_cadence: Cadence | null; payment_terms_days: number | null } | null,
): BillingTerms {
  return { cadence: contract?.billing_cadence ?? org.billing_cadence, termsDays: contract?.payment_terms_days ?? org.payment_terms_days };
}

export const dueOn = (issuedOn: string, termsDays: number): string => addDays(issuedOn, termsDays);

/** Local dates [from, to] (inclusive) of a stored half-open period [start, end). */
export function runDates(startIso: string, endIso: string, tz: string): { from: string; to: string } {
  return { from: isoToLocalDate(startIso, tz), to: isoToLocalDate(new Date(Date.parse(endIso) - 1).toISOString(), tz) };
}

/** First and last billable local date of a contract: an end at midnight makes the day before the last one. */
export function contractDates(startIso: string, endIso: string | null, tz: string): { first: string; last: string | null } {
  return { first: isoToLocalDate(startIso, tz), last: endIso ? runDates(startIso, endIso, tz).to : null };
}

/** The draft bill's default period: the month around `today` (or the contract's first or last month), clipped to the contract. */
export function defaultPeriod(startIso: string, endIso: string | null, tz: string, today: string): { from: string; to: string } {
  const { first, last } = contractDates(startIso, endIso, tz);
  const anchor = today < first ? first : last && today > last ? last : today;
  return clip(monthBounds(anchor), first, last)!;
}

/** The billing period of a cadence that contains a local date: its month, half-month or Monday–Sunday week. */
export function cadenceBucket(cadence: Exclude<Cadence, "contract_end">, date: string): { from: string; to: string } {
  const month = monthBounds(date);
  if (cadence === "monthly") return month;
  if (cadence === "semimonthly") return date <= `${date.slice(0, 7)}-15` ? { from: month.from, to: `${date.slice(0, 7)}-15` } : { from: `${date.slice(0, 7)}-16`, to: month.to };
  const monday = addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
  return { from: monday, to: addDays(monday, 6) };
}

/**
 * The next period to bill under a cadence: from the day after `billedThrough` (or the contract's
 * first day) to the end of that cadence period, within the contract. Null when everything up to
 * the contract's end is billed, or, for `contract_end`, while the contract has no end date.
 */
export function nextPeriod(
  cadence: Cadence,
  startIso: string,
  endIso: string | null,
  tz: string,
  billedThrough: string | null,
): { from: string; to: string } | null {
  const { first, last } = contractDates(startIso, endIso, tz);
  const from = billedThrough && billedThrough >= first ? addDays(billedThrough, 1) : first;
  if (last && from > last) return null;
  if (cadence === "contract_end") return last ? { from, to: last } : null;
  return clip({ from, to: cadenceBucket(cadence, from).to }, first, last);
}

/** Every period still to bill that starts on or before `until`, oldest first (at most `max`). */
export function periodsUntil(
  cadence: Cadence,
  startIso: string,
  endIso: string | null,
  tz: string,
  billedThrough: string | null,
  until: string,
  max = 60,
): { from: string; to: string }[] {
  const out: { from: string; to: string }[] = [];
  let through = billedThrough;
  while (out.length < max) {
    const p = nextPeriod(cadence, startIso, endIso, tz, through);
    if (!p || p.from > until) break;
    out.push(p);
    through = p.to;
  }
  return out;
}

function clip(p: { from: string; to: string }, first: string, last: string | null): { from: string; to: string } | null {
  const from = p.from < first ? first : p.from;
  const to = last && p.to > last ? last : p.to;
  return from <= to ? { from, to } : null;
}

/** JSON with object keys sorted, so a result read back from jsonb (which reorders keys) compares equal. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    entries.sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** Whether two engine results bill the same thing (same lines, totals and warnings). */
export function sameResult(a: BillingResult, b: BillingResult): boolean {
  const key = (r: BillingResult) => canonical([r.period, r.lines, r.subtotalCents, r.taxCents, r.totalCents, r.warnings, r.engineVersion]);
  return key(a) === key(b);
}

export type RunState = "draft" | "void" | "paid" | "overdue" | "pending";

/** Where a run stands for the owner: an issued run is paid, overdue (due before today and still owed) or pending. */
export function runState(status: "draft" | "issued" | "void", outstandingCents: number, dueOn: string | null, today: string): RunState {
  if (status !== "issued") return status;
  if (outstandingCents <= 0) return "paid";
  return dueOn && dueOn < today ? "overdue" : "pending";
}
