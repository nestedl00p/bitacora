import type { PhotoReading } from "./schema";

export type Verification = "match" | "mismatch" | "unverified";

/**
 * Checks the value the operator typed against what was read from the photo. Works in tenths
 * of an hour to avoid float drift. A meter without a tenths drum reads as a whole number, so a
 * typed 1234.5 still matches a read 1234. Low-confidence or unreadable photos never count as a
 * mismatch: they only leave the reading unverified.
 */
export function verifyReading(typedHours: number, read: PhotoReading, toleranceTenths = 1): Verification {
  if (read.hourMeter === null || read.confidence === "low") return "unverified";
  const typed = Math.round(typedHours * 10);
  const seen = Math.round(read.hourMeter * 10);
  if (Math.abs(typed - seen) <= toleranceTenths) return "match";
  const wholeOnly = seen % 10 === 0;
  if (wholeOnly && Math.floor(typed / 10) === seen / 10) return "match";
  return "mismatch";
}
