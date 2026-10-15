import type { ContractMachine } from "./schema.js";
import { addDays, intersect, type Interval, localDate, localDatesIn, localDayInterval, toMs, weekdayOf } from "./time.js";

/** Step 1 — clip a machine's on/off-rent times to the billing period. */
export function onRentWindow(machine: ContractMachine, period: Interval): Interval | null {
  const offRent = machine.offRentAt === null ? Number.POSITIVE_INFINITY : toMs(machine.offRentAt);
  return intersect({ start: toMs(machine.onRentAt), end: offRent }, period);
}

export interface CalendarRules {
  tz: string;
  billableWeekdays: number[];
  holidays: ReadonlySet<string>;
}

export const isBillableDate = (date: string, rules: CalendarRules): boolean =>
  rules.billableWeekdays.includes(weekdayOf(date)) && !rules.holidays.has(date);

/** Step 2 — the parts of a window that fall on billable local days. */
export function billableIntervals(window: Interval, rules: CalendarRules): Interval[] {
  const out: Interval[] = [];
  for (const date of localDatesIn(window, rules.tz)) {
    if (!isBillableDate(date, rules)) continue;
    const part = intersect(window, localDayInterval(date, rules.tz));
    if (part) out.push(part);
  }
  return out;
}

/** Billable days in the local calendar month containing `ms` (for monthDefinition = calendar). */
export function billableDaysInMonth(ms: number, rules: CalendarRules): number {
  const first = `${localDate(ms, rules.tz).slice(0, 7)}-01`;
  let count = 0;
  for (let d = first; d.slice(0, 7) === first.slice(0, 7); d = addDays(d, 1)) {
    if (isBillableDate(d, rules)) count++;
  }
  return count;
}
