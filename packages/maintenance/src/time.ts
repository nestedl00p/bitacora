/** Local calendar date "YYYY-MM-DD" of an instant in an IANA time zone. */
export function localDate(ms: number, tz: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(ms));
}

/** Local hour 0–23 of an instant. */
export function localHour(ms: number, tz: string): number {
  return Number(
    new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone: tz }).format(new Date(ms)),
  );
}

export const DAY_MS = 86_400_000;
