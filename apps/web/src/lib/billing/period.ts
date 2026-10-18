import type { BillingResult } from "@bitacora/billing";
import { addDays, isoToLocalDate, monthBounds } from "../time";

/** Days between issuing a run and its due date, unless the owner picks another date. */
export const PAYMENT_TERMS_DAYS = 7;

export const defaultDueOn = (today: string): string => addDays(today, PAYMENT_TERMS_DAYS);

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

/**
 * A calendar month ("YYYY-MM") clipped to a contract's dates, or null when the contract doesn't
 * reach into that month.
 */
export function monthPeriod(month: string, startIso: string, endIso: string | null, tz: string): { from: string; to: string } | null {
  const { first, last } = contractDates(startIso, endIso, tz);
  return clip(monthBounds(`${month}-01`), first, last);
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
