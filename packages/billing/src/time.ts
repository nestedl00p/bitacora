import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/** Half-open interval [start, end) in epoch milliseconds. */
export interface Interval {
  start: number;
  end: number;
}

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;

export const toMs = (iso: string): number => Date.parse(iso);

/** Local calendar date (YYYY-MM-DD) of an instant in the given time zone. */
export const localDate = (ms: number, tz: string): string => formatInTimeZone(ms, tz, "yyyy-MM-dd");

/** Instant of local midnight at the start of a local date. */
export const startOfLocalDay = (date: string, tz: string): number =>
  fromZonedTime(`${date}T00:00:00`, tz).getTime();

export const addDays = (date: string, n: number): string => {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** 0 = Sunday … 6 = Saturday, for a local date string. */
export const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay();

/** Every local date touched by [start, end). */
export function localDatesIn(iv: Interval, tz: string): string[] {
  if (iv.end <= iv.start) return [];
  const dates: string[] = [];
  const last = localDate(iv.end - 1, tz);
  for (let d = localDate(iv.start, tz); d <= last; d = addDays(d, 1)) dates.push(d);
  return dates;
}

export function localDayInterval(date: string, tz: string): Interval {
  return { start: startOfLocalDay(date, tz), end: startOfLocalDay(addDays(date, 1), tz) };
}

export function intersect(a: Interval, b: Interval): Interval | null {
  const start = Math.max(a.start, b.start);
  const end = Math.min(a.end, b.end);
  return end > start ? { start, end } : null;
}

/** Sort and merge overlapping or touching intervals. */
export function normalize(list: Interval[]): Interval[] {
  const sorted = list.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv.start <= last.end) last.end = Math.max(last.end, iv.end);
    else out.push({ ...iv });
  }
  return out;
}

export function intersectAll(a: Interval[], b: Interval[]): Interval[] {
  const out: Interval[] = [];
  for (const x of normalize(a)) for (const y of normalize(b)) {
    const i = intersect(x, y);
    if (i) out.push(i);
  }
  return normalize(out);
}

export function subtract(a: Interval[], b: Interval[]): Interval[] {
  let rest = normalize(a);
  for (const cut of normalize(b)) {
    const next: Interval[] = [];
    for (const iv of rest) {
      if (cut.end <= iv.start || cut.start >= iv.end) {
        next.push(iv);
        continue;
      }
      if (cut.start > iv.start) next.push({ start: iv.start, end: cut.start });
      if (cut.end < iv.end) next.push({ start: cut.end, end: iv.end });
    }
    rest = next;
  }
  return rest;
}

/**
 * Measure intervals in "day-minutes": each local day counts as 1440 minutes regardless of
 * its real length, so DST days never bill as 23 or 25 hours. Rounded once, to the minute.
 */
export function dayMinutes(list: Interval[], tz: string): number {
  let total = 0;
  for (const iv of normalize(list)) {
    for (const date of localDatesIn(iv, tz)) {
      const day = localDayInterval(date, tz);
      const part = intersect(iv, day);
      if (part) total += ((part.end - part.start) / (day.end - day.start)) * DAY_MINUTES;
    }
  }
  return Math.round(total);
}

/** Round half away from zero to an integer number of cents. */
export function roundCents(x: number): number {
  const r = Math.round(Math.abs(x) + 1e-9);
  return x < 0 ? -r : r;
}
