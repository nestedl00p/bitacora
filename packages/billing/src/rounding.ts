import type { Policy } from "./schema.js";

const ceilTo = (minutes: number, step: number) => Math.ceil(minutes / step) * step;

/** Step 4 — round elapsed billable time (in day-minutes). */
export function roundElapsed(minutes: number, rule: Policy["rounding"]): number {
  if (minutes <= 0) return 0;
  switch (rule) {
    case "prorate":
      return minutes;
    case "half_day_up":
      return ceilTo(minutes, 720);
    case "full_day_up":
      return ceilTo(minutes, 1440);
    case "nearest_hour":
      return Math.round(minutes / 60) * 60;
  }
}

/**
 * Step 4 for hour-meter billing. Day-based rules have no meaning for metered hours,
 * so half_day_up and full_day_up round metered time up to the next whole hour.
 */
export function roundMetered(minutes: number, rule: Policy["rounding"]): number {
  if (minutes <= 0) return 0;
  switch (rule) {
    case "prorate":
      return minutes;
    case "nearest_hour":
      return Math.round(minutes / 60) * 60;
    case "half_day_up":
    case "full_day_up":
      return ceilTo(minutes, 60);
  }
}
