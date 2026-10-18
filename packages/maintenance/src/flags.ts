export const READING_KINDS = ["shift_start", "shift_end", "manual", "meter_reset"] as const;
export type ReadingKind = (typeof READING_KINDS)[number];

/** Flags stored on a reading. photo_mismatch is set by the photo check, not here. */
export const COMPUTED_FLAGS = ["decreased", "impossible_jump", "off_shift_use"] as const;
export type ComputedFlag = (typeof COMPUTED_FLAGS)[number];
export type ReadingFlag = ComputedFlag | "photo_mismatch";

export interface ReadingPoint {
  kind: ReadingKind;
  readAt: number;
  hourMeter: number;
}

const TENTH = 0.1;

/**
 * Flags for a reading given the previous one on the same machine. A meter_reset is never
 * flagged for going down; it is the new baseline. Tenths of an hour of slack cover mechanical
 * counters. Matches private.reading_flags in the database.
 */
export function readingFlags(prev: ReadingPoint | null, next: ReadingPoint): ComputedFlag[] {
  if (!prev || next.kind === "meter_reset") return [];
  const flags: ComputedFlag[] = [];
  if (next.hourMeter < prev.hourMeter) {
    flags.push("decreased");
  } else if (next.hourMeter - prev.hourMeter > (next.readAt - prev.readAt) / 3_600_000 + TENTH) {
    flags.push("impossible_jump");
  }
  if (next.kind === "shift_start" && prev.kind === "shift_end" && next.hourMeter > prev.hourMeter + TENTH) {
    flags.push("off_shift_use");
  }
  return flags;
}

/** Warn in the form before sending: lower than last, or more than 24 h above it. */
export function submitWarnings(prevHours: number | null, typed: number): { lower: boolean; jump: boolean } {
  if (prevHours === null) return { lower: false, jump: false };
  return { lower: typed < prevHours, jump: typed > prevHours + 24 };
}

/** The QR page suggests start of day unless today's last reading was already a start. */
export function suggestShiftKind(lastToday: ReadingKind | null): "shift_start" | "shift_end" {
  return lastToday === "shift_start" ? "shift_end" : "shift_start";
}
