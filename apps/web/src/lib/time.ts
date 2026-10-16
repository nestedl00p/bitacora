import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/** "YYYY-MM-DD" today in the org's time zone. */
export const todayLocal = (tz: string, now: Date = new Date()): string => formatInTimeZone(now, tz, "yyyy-MM-dd");

/** Instant (ISO, UTC) of a wall-clock date and time in the org's time zone. */
export function wallToIso(date: string, time: string = "00:00", tz: string): string {
  return fromZonedTime(`${date}T${time}:00`, tz).toISOString();
}

/** Value for <input type="datetime-local"> showing an instant in the org's time zone. */
export const isoToLocalInput = (iso: string, tz: string): string => formatInTimeZone(new Date(iso), tz, "yyyy-MM-dd'T'HH:mm");

/** Instant of a <input type="datetime-local"> value read in the org's time zone; null when empty or invalid. */
export function localInputToIso(value: string | null | undefined, tz: string): string | null {
  const m = value?.trim().match(/^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/);
  if (!m) return null;
  return wallToIso(m[1]!, m[2]!, tz);
}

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
