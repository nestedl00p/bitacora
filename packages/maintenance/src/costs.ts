import { meterOffset, type MeterReading } from "./due";
import { DAY_MS, localDate } from "./time";

export interface RepairPoint {
  id: string;
  machineId: string;
  performedAt: number;
  hourMeter: number;
}

export interface RepairDurability {
  repairId: string;
  /** The machine's next repair, or null while this one still holds. */
  nextRepairId: string | null;
  /** Hours run until the next repair (or until the latest reading). Null without a later meter value. */
  hours: number | null;
  /** Days until the next repair (or until now). */
  days: number;
  /** True while there has been no repair since. */
  holding: boolean;
}

const round1 = (n: number) => Math.round(n * 10) / 10;

/**
 * How long each repair held: hours and days until the same machine's next repair. The last
 * repair is measured up to the latest reading and now. Meter replacements are bridged with the
 * readings around them (see meterOffset), so pass public.meter_points' rows for the machine.
 */
export function repairDurability(repairs: RepairPoint[], readings: MeterReading[], now: number): Map<string, RepairDurability> {
  const out = new Map<string, RepairDurability>();
  const machines = new Set(repairs.map((r) => r.machineId));
  for (const machineId of machines) {
    const mine = readings.filter((r) => r.machineId === machineId).sort((a, b) => a.readAt - b.readAt);
    const offsetAt = meterOffset(mine);
    const last = mine.at(-1);
    const current = last ? last.hourMeter + offsetAt(last.readAt) : null;
    const sorted = repairs.filter((r) => r.machineId === machineId).sort((a, b) => a.performedAt - b.performedAt);
    sorted.forEach((r, i) => {
      const next = sorted[i + 1];
      const at = r.hourMeter + offsetAt(r.performedAt);
      const end = next ? next.hourMeter + offsetAt(next.performedAt) : current;
      const hours = end !== null && end >= at ? round1(end - at) : null;
      out.set(r.id, {
        repairId: r.id,
        nextRepairId: next?.id ?? null,
        hours,
        days: round1(Math.max(0, (next ? next.performedAt : now) - r.performedAt) / DAY_MS),
        holding: !next,
      });
    });
  }
  return out;
}

/** Average hours and days between consecutive repairs of a machine; null with fewer than two. */
export function meanBetweenRepairs(durability: RepairDurability[]): { hours: number | null; days: number } | null {
  const done = durability.filter((d) => !d.holding);
  if (done.length === 0) return null;
  const withHours = done.filter((d) => d.hours !== null);
  return {
    hours: withHours.length ? round1(withHours.reduce((s, d) => s + d.hours!, 0) / withHours.length) : null,
    days: round1(done.reduce((s, d) => s + d.days, 0) / done.length),
  };
}

export interface FuelFill {
  id: string;
  machineId: string;
  filledAt: number;
  liters: number;
  hourMeter: number | null;
}

/**
 * Liters per hour for each fill, assuming the tank is filled to full each time: a fill's liters
 * were burned over the hours since the previous fill with an hour meter. Null for the first fill,
 * fills without an hour meter, and when the meter didn't move.
 */
export function fuelRates(fills: FuelFill[], readings: MeterReading[] = []): Map<string, number | null> {
  const out = new Map<string, number | null>();
  const machines = new Set(fills.map((f) => f.machineId));
  for (const machineId of machines) {
    const offsetAt = meterOffset(readings.filter((r) => r.machineId === machineId).sort((a, b) => a.readAt - b.readAt));
    let prev: number | null = null;
    for (const f of fills.filter((x) => x.machineId === machineId).sort((a, b) => a.filledAt - b.filledAt)) {
      if (f.hourMeter === null) {
        out.set(f.id, null);
        continue;
      }
      const at = f.hourMeter + offsetAt(f.filledAt);
      out.set(f.id, prev !== null && at > prev ? Math.round((f.liters / (at - prev)) * 100) / 100 : null);
      prev = at;
    }
  }
  return out;
}

/** Liters per hour over every fill that has a rate (total liters ÷ total hours, not a mean of rates). */
export function averageFuelRate(fills: FuelFill[], rates: Map<string, number | null>): number | null {
  let liters = 0;
  let hours = 0;
  for (const f of fills) {
    const rate = rates.get(f.id);
    if (!rate) continue;
    liters += f.liters;
    hours += f.liters / rate;
  }
  return hours > 0 ? Math.round((liters / hours) * 100) / 100 : null;
}

export interface CostInputs {
  machines: { id: string; name: string }[];
  /** Services and repairs; costCents is labor and other, without parts. Null for old services recorded without one. */
  maintenance: { machineId: string; kind: "service" | "repair"; performedAt: number; costCents: number | null }[];
  parts: { machineId: string; usedAt: number; quantity: number; unitCostCents: number }[];
  fuel: { machineId: string; filledAt: number; liters: number; costCents: number | null }[];
  /** Income entered by hand, by month ("YYYY-MM-01"). */
  income: { machineId: string; month: string; amountCents: number }[];
  /** Issued bill lines; machineId null for lines that aren't about one machine. `at` is the end of the billed period. */
  billed: { machineId: string | null; at: number; amountCents: number }[];
  /**
   * Payments recorded with their receipt. Only those not linked to a service, repair, order or
   * fill count here (the linked ones are already in those costs): on a machine they are its other
   * expenses, without one they are general expenses.
   */
  expenses?: { machineId: string | null; paidAt: number; amountCents: number; linked: boolean }[];
}

export interface MachineYear {
  machineId: string;
  name: string;
  serviceCents: number;
  repairCents: number;
  partsCents: number;
  fuelCents: number;
  /** Other expenses paid for the machine (not a service, repair, order or fill). */
  otherCents: number;
  fuelLiters: number;
  expenseCents: number;
  billedCents: number;
  manualIncomeCents: number;
  incomeCents: number;
  marginCents: number;
  services: number;
  repairs: number;
  /** Services and fills in the year with no cost: the totals are missing them. */
  missingCosts: number;
}

export interface YearSummary {
  year: number;
  machines: MachineYear[];
  totals: Omit<MachineYear, "machineId" | "name">;
  /** Billed amounts not tied to a machine (contract-wide charges and discounts), in the total only. */
  unassignedBilledCents: number;
  /** Expenses not tied to a machine, in the total only. */
  generalCents: number;
}

/**
 * Expenses and income per machine for a calendar year in the org's time zone. Expenses are
 * services and repairs (labor and other), parts used, fuel and other payments for the machine;
 * income is issued bills plus income entered by hand. General expenses count in the total only.
 * Amounts in cents.
 */
export function yearSummary(inputs: CostInputs, year: number, tz: string): YearSummary {
  const inYear = (ms: number) => localDate(ms, tz).startsWith(`${year}-`);
  const rows = new Map<string, MachineYear>(
    inputs.machines.map((m) => [
      m.id,
      {
        machineId: m.id,
        name: m.name,
        serviceCents: 0,
        repairCents: 0,
        partsCents: 0,
        fuelCents: 0,
        otherCents: 0,
        fuelLiters: 0,
        expenseCents: 0,
        billedCents: 0,
        manualIncomeCents: 0,
        incomeCents: 0,
        marginCents: 0,
        services: 0,
        repairs: 0,
        missingCosts: 0,
      },
    ]),
  );

  for (const e of inputs.maintenance) {
    const r = rows.get(e.machineId);
    if (!r || !inYear(e.performedAt)) continue;
    if (e.costCents === null) r.missingCosts++;
    if (e.kind === "repair") {
      r.repairs++;
      r.repairCents += e.costCents ?? 0;
    } else {
      r.services++;
      r.serviceCents += e.costCents ?? 0;
    }
  }
  for (const p of inputs.parts) {
    const r = rows.get(p.machineId);
    if (r && inYear(p.usedAt)) r.partsCents += Math.round(p.quantity * p.unitCostCents);
  }
  for (const f of inputs.fuel) {
    const r = rows.get(f.machineId);
    if (!r || !inYear(f.filledAt)) continue;
    r.fuelLiters += f.liters;
    if (f.costCents === null) r.missingCosts++;
    r.fuelCents += f.costCents ?? 0;
  }
  for (const i of inputs.income) {
    const r = rows.get(i.machineId);
    if (r && i.month.startsWith(`${year}-`)) r.manualIncomeCents += i.amountCents;
  }
  let generalCents = 0;
  for (const e of inputs.expenses ?? []) {
    if (e.linked || !inYear(e.paidAt)) continue;
    const r = e.machineId ? rows.get(e.machineId) : undefined;
    if (r) r.otherCents += e.amountCents;
    else if (!e.machineId) generalCents += e.amountCents;
  }
  let unassignedBilledCents = 0;
  for (const b of inputs.billed) {
    if (!inYear(b.at)) continue;
    const r = b.machineId ? rows.get(b.machineId) : undefined;
    if (r) r.billedCents += b.amountCents;
    else unassignedBilledCents += b.amountCents;
  }

  const machines = [...rows.values()].map((r) => {
    const expenseCents = r.serviceCents + r.repairCents + r.partsCents + r.fuelCents + r.otherCents;
    const incomeCents = r.billedCents + r.manualIncomeCents;
    return { ...r, fuelLiters: Math.round(r.fuelLiters * 100) / 100, expenseCents, incomeCents, marginCents: incomeCents - expenseCents };
  });

  const keys = [
    "serviceCents",
    "repairCents",
    "partsCents",
    "fuelCents",
    "otherCents",
    "fuelLiters",
    "expenseCents",
    "billedCents",
    "manualIncomeCents",
    "incomeCents",
    "marginCents",
    "services",
    "repairs",
    "missingCosts",
  ] as const;
  const totals = Object.fromEntries(keys.map((k) => [k, machines.reduce((s, m) => s + m[k], 0)])) as YearSummary["totals"];
  totals.fuelLiters = Math.round(totals.fuelLiters * 100) / 100;
  totals.billedCents += unassignedBilledCents;
  totals.incomeCents += unassignedBilledCents;
  totals.marginCents += unassignedBilledCents - generalCents;
  totals.expenseCents += generalCents;

  return { year, machines: machines.sort((a, b) => a.marginCents - b.marginCents), totals, unassignedBilledCents, generalCents };
}

export interface RepairStop {
  startedAt: number;
  endedAt: number | null;
  reasonCode: string;
}

export interface OrderSpan {
  orderedAt: number;
  receivedAt: number | null;
  status: "ordered" | "received" | "cancelled";
}

export interface RepairDowntime {
  totalMs: number;
  /** Part of the stop spent waiting for parts. */
  waitingMs: number;
  workMs: number;
  ongoing: boolean;
}

/**
 * How long a machine was stopped for a repair, and how much of it was waiting for parts: the
 * time the machine's orders were pending during the stop (a stop reported as "waiting for parts"
 * counts whole). Pending orders count up to now; cancelled ones don't count.
 */
export function repairDowntime(stop: RepairStop, orders: OrderSpan[], now: number): RepairDowntime {
  const from = stop.startedAt;
  const to = stop.endedAt ?? now;
  const totalMs = Math.max(0, to - from);
  let waitingMs = 0;
  if (stop.reasonCode === "parts") {
    waitingMs = totalMs;
  } else {
    const spans = orders
      .filter((o) => o.status !== "cancelled")
      .map((o) => [Math.max(from, o.orderedAt), Math.min(to, o.receivedAt ?? now)] as const)
      .filter(([a, b]) => b > a)
      .sort((x, y) => x[0] - y[0]);
    let end = -Infinity;
    for (const [a, b] of spans) {
      if (b <= end) continue;
      waitingMs += b - Math.max(a, end);
      end = b;
    }
  }
  return { totalMs, waitingMs, workMs: totalMs - waitingMs, ongoing: stop.endedAt === null };
}

/** Average days from order to arrival per supplier, over received orders; slowest first. */
export function supplierLeadTimes(
  orders: { supplier: string | null; orderedAt: number; receivedAt: number | null }[],
): { supplier: string; orders: number; avgDays: number }[] {
  const by = new Map<string, number[]>();
  for (const o of orders) {
    if (o.receivedAt === null || !o.supplier?.trim()) continue;
    const key = o.supplier.trim();
    by.set(key, [...(by.get(key) ?? []), Math.max(0, o.receivedAt - o.orderedAt) / DAY_MS]);
  }
  return [...by]
    .map(([supplier, days]) => ({ supplier, orders: days.length, avgDays: round1(days.reduce((s, d) => s + d, 0) / days.length) }))
    .sort((a, b) => b.avgDays - a.avgDays || a.supplier.localeCompare(b.supplier));
}
