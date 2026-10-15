import type { DowntimeEvent, Policy } from "./schema.js";
import { type Interval, toMs } from "./time.js";

export type DowntimeStatus =
  | "credited"
  | "under_grace"
  | "not_credited_reason"
  | "unknown_reason"
  | "pending_confirmation"
  | "disputed";

export interface DowntimeAssessment {
  event: DowntimeEvent;
  status: DowntimeStatus;
  /** Whole event, with an open event running until the end of the billing period. */
  span: Interval;
  open: boolean;
  /** The part of the event that earns credit (before clipping to billable time). */
  credit: Interval | null;
}

/**
 * Step 3 (per event) — decide whether a downtime event earns credit under the policy.
 * The grace check uses the full event duration, so an event spanning two billing periods
 * is judged the same way in both.
 */
export function assessDowntime(
  event: DowntimeEvent,
  rules: Policy["downtime"],
  periodEnd: number,
): DowntimeAssessment {
  const start = toMs(event.startedAt);
  const open = event.endedAt === null;
  const end = open ? Math.max(start, periodEnd) : toMs(event.endedAt!);
  const span = { start, end };
  const base = { event, span, open, credit: null };

  if (event.customerStatus === "disputed") return { ...base, status: "disputed" };
  if (rules.nonCreditedReasons.includes(event.reasonCode)) return { ...base, status: "not_credited_reason" };
  if (!rules.creditedReasons.includes(event.reasonCode)) return { ...base, status: "unknown_reason" };
  if (rules.requireCustomerConfirmation && event.customerStatus === "pending") {
    return { ...base, status: "pending_confirmation" };
  }

  const graceMs = rules.graceHours * 3_600_000;
  if (end - start <= graceMs) return { ...base, status: "under_grace" };
  const creditStart = rules.graceMode === "deductible" ? start + graceMs : start;
  return { ...base, status: "credited", credit: { start: creditStart, end } };
}
