import type { ReadingKind } from "./flags";
import { localDate, localHour } from "./time";

export type MissingShift = "missing_start" | "missing_end";

export interface LastReading {
  kind: ReadingKind;
  readAt: number;
}

/**
 * A machine on rent with no shift-start reading by `startHour` (default 10:00 local), or no
 * shift end once the next local day has begun.
 */
export function missingShift(args: {
  onRent: boolean;
  last: LastReading | null;
  now: number;
  tz: string;
  startHour?: number;
}): MissingShift | null {
  if (!args.onRent) return null;
  const today = localDate(args.now, args.tz);
  const hour = localHour(args.now, args.tz);
  const startHour = args.startHour ?? 10;
  if (!args.last) return hour >= startHour ? "missing_start" : null;

  const lastDay = localDate(args.last.readAt, args.tz);
  if (args.last.kind === "shift_start") {
    return lastDay < today ? "missing_end" : null;
  }
  if (lastDay < today && hour >= startHour) return "missing_start";
  return null;
}
