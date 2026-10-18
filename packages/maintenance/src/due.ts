import type { ReadingKind } from "./flags";
import { DAY_MS } from "./time";

export type ServiceStatus = "ok" | "due_soon" | "overdue";

export interface Schedule {
  id: string;
  name: string;
  intervalHours: number;
  dueSoonHours: number;
  categoryId: string | null;
  machineId: string | null;
  active: boolean;
}

export interface Service {
  machineId: string;
  scheduleId: string | null;
  hourMeter: number;
  performedAt: number;
}

export interface MeterReading {
  machineId: string;
  readAt: number;
  hourMeter: number;
  kind?: ReadingKind;
}

export interface ServiceDue {
  scheduleId: string;
  name: string;
  nextDue: number;
  remaining: number;
  status: ServiceStatus;
  /** remaining ÷ average daily hours; null when there isn't enough history. */
  estimatedDays: number | null;
}

/**
 * A machine with any of its own schedules uses those instead of the category's. Inactive
 * rows are ignored.
 */
export function schedulesForMachine(
  machine: { id: string; categoryId: string | null },
  schedules: Schedule[],
): Schedule[] {
  const own = schedules.filter((s) => s.active && s.machineId === machine.id);
  if (own.length > 0) return own;
  return schedules.filter((s) => s.active && s.categoryId !== null && s.categoryId === machine.categoryId);
}

/** Days of readings averageDailyHours looks back over. */
export const AVG_LOOKBACK_DAYS = 14;

/** Hours run per day over the lookback window, splitting at meter_reset. Null with fewer than two points. */
export function averageDailyHours(readings: MeterReading[], now: number, lookbackDays = AVG_LOOKBACK_DAYS): number | null {
  const from = now - lookbackDays * DAY_MS;
  const inWindow = readings
    .filter((r) => r.readAt >= from && r.readAt <= now)
    .sort((a, b) => a.readAt - b.readAt);
  if (inWindow.length < 2) return null;

  let hours = 0;
  let baseline = inWindow[0]!;
  let last = inWindow[0]!;
  for (const r of inWindow.slice(1)) {
    if (r.kind === "meter_reset") {
      if (last.readAt > baseline.readAt && last.hourMeter >= baseline.hourMeter) {
        hours += last.hourMeter - baseline.hourMeter;
      }
      baseline = r;
    }
    last = r;
  }
  if (last.readAt > baseline.readAt && last.hourMeter >= baseline.hourMeter) {
    hours += last.hourMeter - baseline.hourMeter;
  }
  const days = (last.readAt - inWindow[0]!.readAt) / DAY_MS;
  if (days <= 0 || hours < 0) return null;
  return hours / days;
}

/**
 * next_due = last service hour_meter + interval (or the first reading, if there's no service
 * yet). remaining = next_due − current. Status is overdue at 0, due_soon within dueSoonHours.
 */
export function serviceDue(
  currentHourMeter: number | null,
  firstReadingHourMeter: number | null,
  lastService: Service | null,
  schedule: Schedule,
  avgDailyHours: number | null,
): ServiceDue | null {
  const baseline = lastService?.hourMeter ?? firstReadingHourMeter;
  if (baseline === null || currentHourMeter === null) return null;
  const nextDue = baseline + schedule.intervalHours;
  const remaining = Math.round((nextDue - currentHourMeter) * 10) / 10;
  const status: ServiceStatus = remaining <= 0 ? "overdue" : remaining <= schedule.dueSoonHours ? "due_soon" : "ok";
  const estimatedDays =
    avgDailyHours && avgDailyHours > 0 ? Math.max(0, Math.round((remaining / avgDailyHours) * 10) / 10) : null;
  return { scheduleId: schedule.id, name: schedule.name, nextDue, remaining, status, estimatedDays };
}

/**
 * Hours to add to a meter value read at time t so values from before and after a meter
 * replacement are on one scale. Each meter_reset adds the last value of the old meter minus the
 * new meter's first value; hours run between that last reading and the swap are not known.
 */
export function meterOffset(sorted: MeterReading[]): (t: number) => number {
  const steps: { at: number; offset: number }[] = [];
  let offset = 0;
  sorted.forEach((r, i) => {
    if (r.kind !== "meter_reset") return;
    const prev = sorted[i - 1];
    if (prev) offset += prev.hourMeter - r.hourMeter;
    steps.push({ at: r.readAt, offset });
  });
  return (t) => steps.filter((s) => s.at <= t).at(-1)?.offset ?? 0;
}

/**
 * Service status for each of a machine's schedules. `readings` must include the first and
 * latest reading, every meter_reset with the reading before it, and the recent ones for the
 * average (public.meter_points returns exactly that). nextDue is on the current meter.
 */
export function dueForMachine(
  machine: { id: string; categoryId: string | null },
  schedules: Schedule[],
  services: Service[],
  readings: MeterReading[],
  now: number,
): ServiceDue[] {
  const mine = readings.filter((r) => r.machineId === machine.id).sort((a, b) => a.readAt - b.readAt);
  const offsetAt = meterOffset(mine);
  const last = mine.at(-1);
  const currentOffset = last ? offsetAt(last.readAt) : 0;
  const current = last ? last.hourMeter + currentOffset : null;
  const first = mine[0]?.hourMeter ?? null;
  const avg = averageDailyHours(mine, now);
  const out: ServiceDue[] = [];
  for (const schedule of schedulesForMachine(machine, schedules)) {
    const lastService = services
      .filter((s) => s.machineId === machine.id && s.scheduleId === schedule.id)
      .sort((a, b) => b.performedAt - a.performedAt)[0];
    const service = lastService ? { ...lastService, hourMeter: lastService.hourMeter + offsetAt(lastService.performedAt) } : null;
    const due = serviceDue(current, first, service, schedule, avg);
    if (due) out.push({ ...due, nextDue: Math.round((due.nextDue - currentOffset) * 10) / 10 });
  }
  return out.sort((a, b) => a.remaining - b.remaining);
}
