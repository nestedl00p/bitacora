import { type BillingResult, calculate, localPeriod, type Policy } from "@bitacora/billing";
import { addDays, wallToIso } from "@/lib/time";

export interface SampleOptions {
  /** Local date (a Monday) the sample rental starts. */
  start: string;
  days: number;
  downtimeDays: number;
  hoursPerDay: number;
  timezone: string;
  holidays: string[];
}

/** The Monday on or after a local date. */
export function nextMonday(date: string): string {
  const dow = new Date(`${date}T00:00:00Z`).getUTCDay();
  return addDays(date, (8 - dow) % 7);
}

/**
 * Runs a sample contract through the engine: one machine on rent from `start` for `days`
 * calendar days, with a confirmed repair from the third day, hour-meter readings at
 * `hoursPerDay`, and one of each extra the policy offers.
 */
export function previewSample(policy: Policy, o: SampleOptions): BillingResult {
  const at = (date: string) => wallToIso(date, "00:00", o.timezone);
  const end = addDays(o.start, o.days);
  const downStart = addDays(o.start, 2);
  return calculate({
    contractId: "ejemplo",
    policy,
    machines: [{ machineId: "m1", name: "Retro (ejemplo)", onRentAt: at(o.start), offRentAt: at(end) }],
    downtime:
      o.downtimeDays > 0
        ? [
            {
              id: "paro-ejemplo",
              machineId: "m1",
              startedAt: at(downStart),
              endedAt: at(addDays(downStart, o.downtimeDays)),
              reasonCode: "repair",
              customerStatus: "confirmed",
            },
          ]
        : [],
    readings: [
      { machineId: "m1", readAt: at(o.start), hourMeter: 1000 },
      { machineId: "m1", readAt: at(end), hourMeter: 1000 + o.hoursPerDay * o.days },
    ],
    extras: policy.extras.map((x, i) => ({ id: `x${i}`, code: x.code, machineId: "m1", quantity: 1, at: at(o.start) })),
    period: localPeriod(o.start, addDays(end, -1), o.timezone),
    timezone: o.timezone,
    holidays: o.holidays,
  });
}
