/** "12 oct 2026" in the org's time zone. */
export function formatDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(iso));
}

/** "12 oct, 09:30" in the org's time zone. */
export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(
    new Date(iso),
  );
}

const isLocalMidnight = (iso: string, timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(new Date(iso)) === "00:00";

/**
 * The last day of something that ends at `iso`: an end at local midnight means the previous
 * day was the last one ("through Oct 24"), so it shows that day.
 */
export function formatEndDate(iso: string, timeZone: string): string {
  const ms = Date.parse(iso);
  return formatDate(new Date(isLocalMidnight(iso, timeZone) ? ms - 1 : ms).toISOString(), timeZone);
}

/**
 * A start or end instant the way people say it: just the date when it falls at midnight
 * (an end at midnight shows the last full day), otherwise date and time.
 */
export function formatMoment(iso: string, timeZone: string, kind: "start" | "end" = "start"): string {
  if (!isLocalMidnight(iso, timeZone)) return formatDateTime(iso, timeZone);
  return kind === "end" ? formatEndDate(iso, timeZone) : formatDate(iso, timeZone);
}

/** Hour-meter value with a thin space before the unit: "4,210.5 h". */
export function formatHours(hours: number): string {
  return `${hours.toLocaleString("en-US", { maximumFractionDigits: 1 })} h`;
}

/** How long something lasted, as people say it: "45 min", "3 h 20 min", "2 d 6 h". */
export function formatDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const min = minutes % 60;
  if (d > 0) return h > 0 ? `${d} d ${h} h` : `${d} d`;
  if (h > 0) return min > 0 ? `${h} h ${min} min` : `${h} h`;
  return `${min} min`;
}

/** A calendar date ("YYYY-MM-DD") as "12 oct 2026". Noon UTC keeps it on the same day in any American time zone. */
export function formatLocalDate(date: string, timeZone: string): string {
  return formatDate(`${date}T12:00:00Z`, timeZone);
}
