import { addDays, startOfLocalDay } from "./time.js";

/** Billing period covering local dates `from` through `to` inclusive, as ISO instants. */
export function localPeriod(from: string, to: string, tz: string): { start: string; end: string } {
  return {
    start: new Date(startOfLocalDay(from, tz)).toISOString(),
    end: new Date(startOfLocalDay(addDays(to, 1), tz)).toISOString(),
  };
}
