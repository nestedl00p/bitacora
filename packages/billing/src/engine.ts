import { billableDaysInMonth, billableIntervals, type CalendarRules, onRentWindow } from "./calendar";
import { assessDowntime, type DowntimeAssessment } from "./downtime";
import { dateRange, money, num, qtyUnit, reasonLabel, unitName } from "./format";
import { cheapestBetween, type PricedTier, priceMinutes, tierDefs } from "./pricing";
import { roundElapsed, roundMetered } from "./rounding";
import {
  type BillingInput,
  BillingInputSchema,
  type BillingInputRaw,
  type BillingLine,
  type BillingResult,
  type BillingWarning,
  type ContractMachine,
  type LineUnit,
  type Policy,
  type Rates,
} from "./schema";
import {
  DAY_MINUTES,
  dayMinutes,
  type Interval,
  intersect,
  intersectAll,
  normalize,
  roundCents,
  subtract,
  toMs,
} from "./time";
import { allowanceHours, baseHourlyCents, meterUsage } from "./usage";

export const ENGINE_VERSION = "1.0.0";

interface Ctx {
  input: BillingInput;
  tz: string;
  period: Interval;
  holidays: ReadonlySet<string>;
  warnings: BillingWarning[];
}

interface SlotResult {
  lines: BillingLine[];
  /** Billed days after credits, used by per-day extras. */
  billedDays: number;
}

const line = (l: BillingLine): BillingLine => l;

/**
 * Compute the bill for one contract and one billing period. Pure and deterministic: no clock,
 * database or network access. Throws a ZodError when the input is invalid.
 */
export function calculate(raw: BillingInputRaw): BillingResult {
  const input = BillingInputSchema.parse(raw);
  const ctx: Ctx = {
    input,
    tz: input.timezone,
    period: { start: toMs(input.period.start), end: toMs(input.period.end) },
    holidays: new Set(input.holidays),
    warnings: [],
  };

  const onContract = new Set(input.machines.map((m) => m.machineId));
  for (const e of input.downtime) {
    if (onContract.has(e.machineId)) continue;
    ctx.warnings.push({
      code: "DOWNTIME_UNKNOWN_MACHINE",
      machineId: e.machineId,
      refId: e.id,
      message_es: `El paro ${e.id} es de una máquina que no está en este contrato; se ignoró.`,
      message_en: `Downtime ${e.id} belongs to a machine not on this contract; ignored.`,
    });
  }

  const lines: BillingLine[] = [];
  const billedDays = new Map<string, number>();
  for (const machines of groupSlots(input.machines)) {
    const result = billSlot(machines, ctx);
    lines.push(...result.lines);
    for (const m of machines) billedDays.set(m.machineId, result.billedDays);
  }

  // Step 8 — extras.
  lines.push(...extraLines(ctx, billedDays));

  // Step 9 — manual adjustments.
  for (const a of input.adjustments) {
    lines.push(
      line({
        code: "adjustment",
        machineId: null,
        quantity: 1,
        unit: "flat",
        unitPriceCents: a.amountCents,
        amountCents: a.amountCents,
        explanation_es: `Ajuste: ${a.reason}`,
        explanation_en: `Adjustment: ${a.reason}`,
      }),
    );
  }

  // Step 10 — tax and totals.
  let linesTotal = lines.reduce((s, l) => s + l.amountCents, 0);
  if (linesTotal < 0) {
    ctx.warnings.push({
      code: "NEGATIVE_TOTAL_CLAMPED",
      message_es: `Las líneas suman ${money(linesTotal)}; el total se dejó en $0.00. Revisar ajustes.`,
      message_en: `Lines add up to ${money(linesTotal)}; the total was set to $0.00. Review adjustments.`,
    });
    linesTotal = 0;
  }
  const { ratePct, pricesIncludeTax } = input.policy.tax;
  let subtotalCents: number;
  let taxCents: number;
  if (pricesIncludeTax) {
    subtotalCents = roundCents(linesTotal / (1 + ratePct / 100));
    taxCents = linesTotal - subtotalCents;
  } else {
    subtotalCents = linesTotal;
    taxCents = roundCents((linesTotal * ratePct) / 100);
  }

  return {
    contractId: input.contractId,
    period: input.period,
    lines,
    subtotalCents,
    taxCents,
    totalCents: subtotalCents + taxCents,
    taxRatePct: ratePct,
    pricesIncludeTax,
    warnings: ctx.warnings,
    engineVersion: ENGINE_VERSION,
  };
}

function groupSlots(machines: ContractMachine[]): ContractMachine[][] {
  const slots = new Map<string, ContractMachine[]>();
  for (const m of machines) {
    const key = m.slot ?? m.machineId;
    slots.set(key, [...(slots.get(key) ?? []), m]);
  }
  return [...slots.values()].map((ms) => ms.sort((a, b) => toMs(a.onRentAt) - toMs(b.onRentAt)));
}

const definedRates = (r: Rates | undefined): Rates =>
  Object.fromEntries(Object.entries(r ?? {}).filter(([, v]) => v !== undefined)) as Rates;

function billSlot(machines: ContractMachine[], ctx: Ctx): SlotResult {
  const first = machines[0]!;
  const policy = first.policy ?? ctx.input.policy;
  const rates: Rates = { ...policy.rates, ...definedRates(first.rateOverrides) };
  const name = [...new Set(machines.map((m) => m.name ?? m.machineId))].join(" → ");
  const machineId = first.machineId;
  const rules: CalendarRules = { tz: ctx.tz, billableWeekdays: policy.billableWeekdays, holidays: ctx.holidays };

  // Step 1 — resolve the period per machine.
  const windows = machines
    .map((m) => ({ m, window: onRentWindow(m, ctx.period) }))
    .filter((w): w is { m: ContractMachine; window: Interval } => w.window !== null);
  if (windows.length === 0) return { lines: [], billedDays: 0 };
  const rentalStart = toMs(first.onRentAt);
  const startsInPeriod = rentalStart >= ctx.period.start && rentalStart < ctx.period.end;

  // Step 2 — billable calendar.
  const billableByMachine = new Map<string, Interval[]>();
  for (const { m, window } of windows) {
    billableByMachine.set(m.machineId, [...(billableByMachine.get(m.machineId) ?? []), ...billableIntervals(window, rules)]);
  }
  const billable = normalize([...billableByMachine.values()].flat());

  const metered = !!rates.hour && !rates.day && !rates.week && !rates.month;
  if (metered) return billMetered({ ctx, policy, rates, name, machineId, windows, billable, startsInPeriod });
  if (billable.length === 0) return { lines: [], billedDays: 0 };

  // Step 3 — subtract downtime.
  const slotIds = new Set(machines.map((m) => m.machineId));
  const windowOf = (id: string) => normalize(windows.filter((w) => w.m.machineId === id).map((w) => w.window));
  const assessed = ctx.input.downtime
    .filter((e) => slotIds.has(e.machineId))
    .map((e) => assessDowntime(e, policy.downtime, ctx.period.end))
    .filter((a) => intersectAll([a.span], windowOf(a.event.machineId)).length > 0);

  const credited: { a: DowntimeAssessment; parts: Interval[] }[] = [];
  for (const a of assessed) {
    if (a.status !== "credited") continue;
    const parts = intersectAll([a.credit!], billableByMachine.get(a.event.machineId) ?? []);
    if (parts.length > 0) credited.push({ a, parts });
  }
  const net = subtract(billable, credited.flatMap((c) => c.parts));

  // Step 4 — round.
  const gross = roundElapsed(dayMinutes(billable, ctx.tz), policy.rounding);
  const netMinutes = roundElapsed(dayMinutes(net, ctx.tz), policy.rounding);

  // Step 7 (computed here because it sets the gross quantity) — minimum charge on the rental.
  const minimumMinutes = policy.minimum.unit === "day" ? policy.minimum.value * DAY_MINUTES : policy.minimum.value * 60;
  const grossWithMinimum = startsInPeriod ? Math.max(gross, minimumMinutes) : gross;
  // Credit removes exactly the credited time, on top of whatever the minimum charged.
  const creditedMinutes = gross - netMinutes;
  const billedMinutes = grossWithMinimum - creditedMinutes;

  // Step 5 — price the time.
  const weekDays = policy.billableWeekdays.length;
  const monthDays = policy.monthDefinition === "28days" ? 4 * weekDays : billableDaysInMonth(billable[0]!.start, rules);
  const defs = tierDefs(rates, weekDays, monthDays);
  const grossPrice = priceMinutes(gross, defs, policy.cascade);
  const minPrice = priceMinutes(grossWithMinimum, defs, policy.cascade);
  // Credit never raises the bill: charge the cheapest price for any time between net and gross.
  const netPrice =
    creditedMinutes > 0
      ? cheapestBetween(billedMinutes, grossWithMinimum, defs, policy.cascade)
      : { ...minPrice, minutes: grossWithMinimum };
  if (netPrice.minutes > billedMinutes) {
    ctx.warnings.push({
      code: "CREDIT_PRICE_LIMITED",
      machineId,
      message_es: `${name}: con esta política, ${qtyUnit(days(billedMinutes), "day", "es")} costaban más que ${qtyUnit(days(netPrice.minutes), "day", "es")}; se cobró el precio menor. Revisar la política.`,
      message_en: `${name}: under this policy, ${qtyUnit(days(billedMinutes), "day", "en")} priced higher than ${qtyUnit(days(netPrice.minutes), "day", "en")}; the lower price was charged. Review the policy.`,
    });
  }

  const span = dateRange(billable[0]!.start, billable.at(-1)!.end, ctx.tz, "es");
  const spanEn = dateRange(billable[0]!.start, billable.at(-1)!.end, ctx.tz, "en");
  const lines: BillingLine[] = grossPrice.tiers.map((t) => rentalLine(t, machineId, name, span, spanEn));

  if (minPrice.amountCents > grossPrice.amountCents) {
    const min = qtyUnit(policy.minimum.value, policy.minimum.unit, "es");
    const minEn = qtyUnit(policy.minimum.value, policy.minimum.unit, "en");
    lines.push(
      line({
        code: "minimum",
        machineId,
        quantity: days(grossWithMinimum - gross),
        unit: "day",
        unitPriceCents: 0,
        amountCents: minPrice.amountCents - grossPrice.amountCents,
        explanation_es: `Cargo mínimo de ${min} para ${name}: el alquiler fue de ${qtyUnit(days(gross), "day", "es")}`,
        explanation_en: `Minimum charge of ${minEn} for ${name}: the rental was ${qtyUnit(days(gross), "day", "en")}`,
      }),
    );
  }

  const fmtEvents = (lang: "es" | "en") =>
    credited
      .map((c) => `${reasonLabel(c.a.event.reasonCode, lang)} (${dateRange(c.parts[0]!.start, c.parts.at(-1)!.end, ctx.tz, lang)})`)
      .join("; ");
  if (netPrice.amountCents < minPrice.amountCents) {
    const q = days(creditedMinutes);
    lines.push(
      line({
        code: "downtime_credit",
        machineId,
        quantity: q,
        unit: "day",
        unitPriceCents: 0,
        amountCents: netPrice.amountCents - minPrice.amountCents,
        explanation_es: `Crédito ${name}: ${qtyUnit(q, "day", "es")} por ${fmtEvents("es")}`,
        explanation_en: `Credit ${name}: ${qtyUnit(q, "day", "en")} for ${fmtEvents("en")}`,
      }),
    );
  } else if (credited.length > 0) {
    lines.push(
      infoLine(
        machineId,
        `Paro acreditable de ${name} por ${fmtEvents("es")}: el redondeo de la política lo absorbe, sin cambio en el cobro`,
        `Creditable downtime on ${name} for ${fmtEvents("en")}: absorbed by the policy's rounding, no change to the charge`,
      ),
    );
  }

  lines.push(...downtimeNotes(assessed, policy, ctx, name, machineId, windowOf));

  // Step 6 — usage limits.
  if (policy.usage) {
    const ot = overtimeLine({ ctx, policy, rates, name, machineId, windows, tiers: netPrice.tiers });
    if (ot) lines.push(ot);
  }

  return { lines, billedDays: days(billedMinutes) };
}

const days = (minutes: number) => Math.round((minutes / DAY_MINUTES) * 10_000) / 10_000;

function rentalLine(t: PricedTier, machineId: string, name: string, span: string, spanEn: string): BillingLine {
  const unitEs = unitName(t.tier, 1, "es");
  const unitEn = unitName(t.tier, 1, "en");
  const quantity = Math.round(t.units * 10_000) / 10_000;
  if (t.capped) {
    const covered = t.tier === "week" || t.tier === "month" ? days(t.coveredMinutes) : t.coveredMinutes / 60;
    const coveredUnit = t.tier === "day" ? "hour" : "day";
    return line({
      code: "rental",
      machineId,
      quantity,
      unit: t.tier,
      unitPriceCents: t.unitPriceCents,
      amountCents: t.amountCents,
      explanation_es: `Alquiler ${name} (${span}): ${qtyUnit(covered, coveredUnit, "es")} cobrados como 1 ${unitEs} (${money(t.unitPriceCents)}), la tarifa más baja`,
      explanation_en: `Rental ${name} (${spanEn}): ${qtyUnit(covered, coveredUnit, "en")} charged as 1 ${unitEn} (${money(t.unitPriceCents)}), the lower rate`,
    });
  }
  return line({
    code: "rental",
    machineId,
    quantity,
    unit: t.tier,
    unitPriceCents: t.unitPriceCents,
    amountCents: t.amountCents,
    explanation_es: `Alquiler ${name} (${span}): ${qtyUnit(quantity, t.tier, "es")} × ${money(t.unitPriceCents)}/${unitEs}`,
    explanation_en: `Rental ${name} (${spanEn}): ${qtyUnit(quantity, t.tier, "en")} × ${money(t.unitPriceCents)}/${unitEn}`,
  });
}

const infoLine = (machineId: string, es: string, en: string): BillingLine => ({
  code: "downtime_info",
  machineId,
  quantity: 0,
  unit: "day",
  unitPriceCents: 0,
  amountCents: 0,
  explanation_es: es,
  explanation_en: en,
});

/** Zero-amount lines and warnings for downtime that was not credited, so every decision is visible. */
function downtimeNotes(
  assessed: DowntimeAssessment[],
  policy: Policy,
  ctx: Ctx,
  name: string,
  machineId: string,
  windowOf: (id: string) => Interval[],
): BillingLine[] {
  const out: BillingLine[] = [];
  for (const a of assessed) {
    const shown = intersectAll([a.span], windowOf(a.event.machineId));
    const es = dateRange(shown[0]!.start, shown.at(-1)!.end, ctx.tz, "es");
    const en = dateRange(shown[0]!.start, shown.at(-1)!.end, ctx.tz, "en");
    const rEs = reasonLabel(a.event.reasonCode, "es");
    const rEn = reasonLabel(a.event.reasonCode, "en");
    const ref = { machineId: a.event.machineId, refId: a.event.id };

    if (a.open) {
      ctx.warnings.push({
        code: "DOWNTIME_OPEN",
        ...ref,
        message_es: `El paro de ${name} (${rEs}) sigue abierto; se calculó hasta el fin del periodo.`,
        message_en: `Downtime on ${name} (${rEn}) is still open; calculated up to the end of the period.`,
      });
    }
    switch (a.status) {
      case "not_credited_reason":
        out.push(infoLine(machineId, `Paro de ${name} por ${rEs} (${es}): sin crédito según la política`, `Downtime on ${name} for ${rEn} (${en}): not credited under the policy`));
        break;
      case "under_grace": {
        const h = num((a.span.end - a.span.start) / 3_600_000);
        const g = num(policy.downtime.graceHours);
        out.push(infoLine(machineId, `Paro de ${h} h de ${name} por ${rEs} (${es}): dentro de la gracia de ${g} h, sin crédito`, `${h} h downtime on ${name} for ${rEn} (${en}): within the ${g} h grace period, not credited`));
        break;
      }
      case "unknown_reason":
        ctx.warnings.push({
          code: "DOWNTIME_UNKNOWN_REASON",
          ...ref,
          message_es: `El motivo "${a.event.reasonCode}" del paro de ${name} (${es}) no está en la política; no se acreditó.`,
          message_en: `Reason "${a.event.reasonCode}" for downtime on ${name} (${en}) is not in the policy; not credited.`,
        });
        break;
      case "pending_confirmation":
        ctx.warnings.push({
          code: "DOWNTIME_PENDING_CONFIRMATION",
          ...ref,
          message_es: `El cliente no ha confirmado el paro de ${name} (${es}); no se acreditó todavía.`,
          message_en: `The customer has not confirmed downtime on ${name} (${en}); not credited yet.`,
        });
        break;
      case "disputed":
        ctx.warnings.push({
          code: "DOWNTIME_DISPUTED",
          ...ref,
          message_es: `El paro de ${name} (${es}) está en disputa; resolver antes de emitir. No se acreditó.`,
          message_en: `Downtime on ${name} (${en}) is disputed; resolve before issuing. Not credited.`,
        });
        break;
      case "credited":
        break;
    }
  }
  return out;
}

interface SlotArgs {
  ctx: Ctx;
  policy: Policy;
  rates: Rates;
  name: string;
  machineId: string;
  windows: { m: ContractMachine; window: Interval }[];
}

/** Sum hour-meter usage across a slot's machines; null (with a warning) if any is unusable. */
function slotUsage({ ctx, windows }: SlotArgs): { hours: number; detail: string } | null {
  let hours = 0;
  const details: string[] = [];
  for (const { m, window } of windows) {
    const u = meterUsage(ctx.input.readings.filter((r) => r.machineId === m.machineId), window);
    if (!u.ok) {
      const decreased = u.reason === "decreased";
      ctx.warnings.push({
        code: decreased ? "METER_DECREASED" : "MISSING_READINGS",
        machineId: m.machineId,
        message_es: decreased
          ? `El horómetro de ${m.name ?? m.machineId} retrocedió en este periodo; revisar lecturas.`
          : `Faltan lecturas de horómetro de ${m.name ?? m.machineId} en este periodo.`,
        message_en: decreased
          ? `The hour meter on ${m.name ?? m.machineId} went backwards this period; check the readings.`
          : `Missing hour-meter readings for ${m.name ?? m.machineId} this period.`,
      });
      return null;
    }
    hours += u.hours;
    details.push(...u.spans.map((s) => `${num(s.from)} → ${num(s.to)}`));
  }
  return { hours, detail: details.join(", ") };
}

function overtimeLine(args: SlotArgs & { tiers: PricedTier[] }): BillingLine | null {
  const limits = args.policy.usage!;
  const usage = slotUsage(args);
  if (!usage) return null;
  const allowance = allowanceHours(args.tiers, limits);
  const overMinutes = Math.round((usage.hours - allowance) * 60);
  if (overMinutes <= 0) return null;
  const base = baseHourlyCents(args.rates, limits);
  if (base === null) return null;
  const unitPrice = roundCents(base * limits.overtimeMultiplier);
  const hours = overMinutes / 60;
  const m = num(limits.overtimeMultiplier);
  return line({
    code: "overtime",
    machineId: args.machineId,
    quantity: Math.round(hours * 100) / 100,
    unit: "hour",
    unitPriceCents: unitPrice,
    amountCents: roundCents((overMinutes * unitPrice) / 60),
    explanation_es: `Horas extra ${args.name}: ${num(hours)} h sobre ${num(allowance)} h incluidas (uso ${num(usage.hours)} h, horómetro ${usage.detail}) × ${money(unitPrice)}/h (${m}×)`,
    explanation_en: `Overtime ${args.name}: ${num(hours)} h over ${num(allowance)} h included (used ${num(usage.hours)} h, meter ${usage.detail}) × ${money(unitPrice)}/h (${m}×)`,
  });
}

/** Hour-only policies bill hour-meter usage instead of elapsed time. Downtime needs no credit: the meter stops. */
function billMetered(args: SlotArgs & { billable: Interval[]; startsInPeriod: boolean }): SlotResult {
  const { ctx, policy, rates, name, machineId, billable, startsInPeriod } = args;
  const billedDays = days(roundElapsed(dayMinutes(billable, ctx.tz), policy.rounding));
  const usage = slotUsage(args);
  const used = usage ? roundMetered(Math.round(usage.hours * 60), policy.rounding) : 0;
  const rate = rates.hour!;
  const lines: BillingLine[] = [];
  if (usage) {
    const h = used / 60;
    lines.push(
      line({
        code: "usage",
        machineId,
        quantity: Math.round(h * 100) / 100,
        unit: "hour",
        unitPriceCents: rate,
        amountCents: roundCents((used * rate) / 60),
        explanation_es: `Uso ${name}: ${qtyUnit(h, "hour", "es")} según horómetro (${usage.detail}) × ${money(rate)}/hora`,
        explanation_en: `Usage ${name}: ${qtyUnit(h, "hour", "en")} per hour meter (${usage.detail}) × ${money(rate)}/hour`,
      }),
    );
  }

  if (startsInPeriod && policy.minimum.value > 0) {
    let minMinutes: number | null = policy.minimum.value * 60;
    if (policy.minimum.unit === "day") {
      minMinutes = policy.usage ? policy.minimum.value * policy.usage.hoursPerDay * 60 : null;
      if (minMinutes === null) {
        ctx.warnings.push({
          code: "MINIMUM_UNIT_UNSUPPORTED",
          machineId,
          message_es: `Mínimo en días con cobro por horas y sin horas por día definidas; no se aplicó el mínimo a ${name}.`,
          message_en: `Day minimum on an hourly policy without hours per day; minimum not applied to ${name}.`,
        });
      }
    }
    if (minMinutes !== null && used < minMinutes) {
      const minEs = qtyUnit(policy.minimum.value, policy.minimum.unit, "es");
      const minEn = qtyUnit(policy.minimum.value, policy.minimum.unit, "en");
      const short = minMinutes - used;
      lines.push(
        line({
          code: "minimum",
          machineId,
          quantity: Math.round((short / 60) * 100) / 100,
          unit: "hour",
          unitPriceCents: rate,
          amountCents: roundCents((minMinutes * rate) / 60) - roundCents((used * rate) / 60),
          explanation_es: `Cargo mínimo de ${minEs} para ${name}: se usaron ${qtyUnit(used / 60, "hour", "es")}`,
          explanation_en: `Minimum charge of ${minEn} for ${name}: ${qtyUnit(used / 60, "hour", "en")} used`,
        }),
      );
    }
  }
  return { lines, billedDays };
}

function extraLines(ctx: Ctx, billedDays: Map<string, number>): BillingLine[] {
  const out: BillingLine[] = [];
  const longest = Math.max(0, ...billedDays.values());
  for (const x of ctx.input.extras) {
    const def = ctx.input.policy.extras.find((d) => d.code === x.code);
    const unit = x.unit ?? def?.unit;
    const price = x.unitPriceCents ?? def?.priceCents;
    const label = x.label ?? def?.label ?? x.code;
    if (!unit || price === undefined) {
      ctx.warnings.push({
        code: "UNKNOWN_EXTRA",
        refId: x.id,
        message_es: `El cargo extra "${x.code}" no tiene unidad o precio en la política; no se cobró.`,
        message_en: `Extra "${x.code}" has no unit or price in the policy; not charged.`,
      });
      continue;
    }
    if (unit !== "per_day" && x.at && !intersect({ start: toMs(x.at), end: toMs(x.at) + 1 }, ctx.period)) continue;

    const count = x.quantity ?? 1;
    let quantity = count;
    let lineUnit: LineUnit = unit === "flat" ? "flat" : "unit";
    let es = `${label}: ${num(count)} × ${money(price)}`;
    let en = es;
    if (unit === "per_day") {
      const d = x.machineId ? (billedDays.get(x.machineId) ?? 0) : longest;
      if (d <= 0) continue;
      quantity = d * count;
      lineUnit = "day";
      const times = count === 1 ? "" : ` × ${num(count)}`;
      es = `${label}: ${qtyUnit(d, "day", "es")}${times} × ${money(price)}/día`;
      en = `${label}: ${qtyUnit(d, "day", "en")}${times} × ${money(price)}/day`;
    } else if (unit === "flat" && count === 1) {
      es = en = `${label}: ${money(price)}`;
    }
    out.push(
      line({
        code: "extra",
        machineId: x.machineId ?? null,
        quantity: Math.round(quantity * 10_000) / 10_000,
        unit: lineUnit,
        unitPriceCents: price,
        amountCents: roundCents(quantity * price),
        explanation_es: es,
        explanation_en: en,
      }),
    );
  }
  return out;
}
