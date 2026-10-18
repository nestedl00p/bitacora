import { verifyReading } from "../src/compare";
import type { PhotoReading } from "../src/schema";

/**
 * correct: right number, or correctly gave up on an unreadable photo.
 * unreadable: gave up on a photo a person can read (safe, but no help).
 * wrong: a confident number that isn't the real one. This is the costly case: it flags an
 * honest operator, or vouches for a typo.
 */
export type Outcome = "correct" | "unreadable" | "wrong";

export function score(expected: number | null, read: PhotoReading | null): Outcome {
  const gaveUp = !read || read.hourMeter === null || read.confidence === "low";
  if (expected === null) return gaveUp ? "correct" : "wrong";
  if (gaveUp) return "unreadable";
  return verifyReading(expected, read) === "match" ? "correct" : "wrong";
}
