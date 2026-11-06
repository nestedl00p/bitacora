import { formatInTimeZone } from "date-fns-tz";

// The wall-clock conversions live with the actions, which the phone app runs too.
export { isoToLocalInput, localInputToIso, wallToIso } from "@bitacora/actions/time";

/** "YYYY-MM-DD" today in the org's time zone. */
export const todayLocal = (tz: string, now: Date = new Date()): string => formatInTimeZone(now, tz, "yyyy-MM-dd");

/** Local date "YYYY-MM-DD" of an instant. */
export const isoToLocalDate = (iso: string, tz: string): string => formatInTimeZone(new Date(iso), tz, "yyyy-MM-dd");

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** First and last local date of the calendar month containing `date`. */
export function monthBounds(date: string): { from: string; to: string } {
  const [y, m] = date.split("-").map(Number) as [number, number];
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}

export const isLocalDate = (s: string | null | undefined): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
  new Date(`${s}T00:00:00Z`).toISOString().startsWith(s);
