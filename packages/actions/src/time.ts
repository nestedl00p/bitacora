import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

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

/** A minute of slack for clocks and for "now" typed into a form. */
export const SLACK_MS = 60_000;

export const isFuture = (iso: string, now: number = Date.now()): boolean => Date.parse(iso) > now + SLACK_MS;
