import { z } from "zod";

/** Money is always integer cents (USD). */
const Cents = z.number().int().nonnegative();
const SignedCents = z.number().int();
/** An absolute instant, ISO 8601 with an explicit offset or Z. */
const Instant = z.iso.datetime({ offset: true });
/** A local calendar date in the org time zone, YYYY-MM-DD. */
const LocalDate = z.iso.date();

const RateFields = {
  hour: Cents.optional(),
  day: Cents.optional(),
  week: Cents.optional(),
  month: Cents.optional(),
};

export const RatesSchema = z
  .object(RateFields)
  .refine((r) => Object.values(r).some((v) => v !== undefined && v > 0), {
    message: "At least one rate (hour, day, week or month) must be set",
  });

/** Contract-level overrides: any subset, merged over the policy rates. */
export const RateOverridesSchema = z.object(RateFields);

export const ExtraDefinitionSchema = z.object({
  code: z.string().min(1),
  label: z.string().min(1),
  unit: z.enum(["flat", "per_day", "per_unit"]),
  priceCents: Cents,
});

export const PolicySchema = z
  .object({
    name: z.string().min(1),
    rates: RatesSchema,
    /** Best-rate cascade: cap each tier's remainder at the next tier's price. */
    cascade: z.boolean().default(true),
    monthDefinition: z.enum(["calendar", "28days"]).default("28days"),
    usage: z
      .object({
        hoursPerDay: z.number().positive(),
        hoursPerWeek: z.number().positive(),
        hoursPerMonth: z.number().positive(),
        overtimeMultiplier: z.number().min(1),
      })
      .nullable()
      .default(null),
    minimum: z
      .object({ unit: z.enum(["hour", "day"]), value: z.number().min(0) })
      .prefault({ unit: "day", value: 1 }),
    /** 0 = Sunday … 6 = Saturday. */
    billableWeekdays: z
      .array(z.number().int().min(0).max(6))
      .min(1)
      .refine((d) => new Set(d).size === d.length, { message: "Duplicate weekday" })
      .default([1, 2, 3, 4, 5, 6]),
    downtime: z
      .object({
        graceHours: z.number().min(0).default(4),
        /**
         * threshold: events lasting <= graceHours get no credit; longer events are credited in full.
         * deductible: the first graceHours of every event are never credited.
         */
        graceMode: z.enum(["threshold", "deductible"]).default("threshold"),
        creditedReasons: z.array(z.string().min(1)).default(["repair", "parts"]),
        nonCreditedReasons: z.array(z.string().min(1)).default(["customer_damage", "weather", "other"]),
        requireCustomerConfirmation: z.boolean().default(true),
        /** Hours to wait for the customer's WhatsApp answer before noReply applies. Not used by the engine. */
        replyWindowHours: z.number().positive().default(48),
        /** remind: one reminder to the customer, then the owner's digest. auto_confirm: silence counts as yes. */
        noReply: z.enum(["remind", "auto_confirm"]).default("remind"),
      })
      .prefault({}),
    rounding: z.enum(["prorate", "half_day_up", "full_day_up", "nearest_hour"]).default("half_day_up"),
    extras: z.array(ExtraDefinitionSchema).default([]),
    tax: z
      .object({ ratePct: z.number().min(0).max(100), pricesIncludeTax: z.boolean() })
      .prefault({ ratePct: 13, pricesIncludeTax: false }),
    schemaVersion: z.literal(1),
  })
  .refine(
    (p) => !p.downtime.creditedReasons.some((r) => p.downtime.nonCreditedReasons.includes(r)),
    { message: "A reason code cannot be both credited and non-credited", path: ["downtime"] },
  );

export type Policy = z.output<typeof PolicySchema>;
export type PolicyInput = z.input<typeof PolicySchema>;
export type Rates = z.output<typeof RateOverridesSchema>;

export const ContractMachineSchema = z
  .object({
    machineId: z.string().min(1),
    name: z.string().optional(),
    /**
     * Machines sharing a slot are priced as one continuous rental (e.g. a machine swapped
     * mid-contract keeps the cascade). Defaults to the machineId.
     */
    slot: z.string().optional(),
    onRentAt: Instant,
    offRentAt: Instant.nullable().default(null),
    rateOverrides: RateOverridesSchema.optional(),
    /** Category policy snapshot, when it differs from the contract policy. */
    policy: PolicySchema.optional(),
  })
  .refine((m) => m.offRentAt === null || Date.parse(m.offRentAt) >= Date.parse(m.onRentAt), {
    message: "offRentAt must not be before onRentAt",
  });

export const DowntimeEventSchema = z
  .object({
    id: z.string().min(1),
    machineId: z.string().min(1),
    startedAt: Instant,
    endedAt: Instant.nullable().default(null),
    reasonCode: z.string().min(1),
    customerStatus: z.enum(["pending", "confirmed", "disputed"]),
  })
  .refine((e) => e.endedAt === null || Date.parse(e.endedAt) >= Date.parse(e.startedAt), {
    message: "endedAt must not be before startedAt",
  });

export const UsageReadingSchema = z.object({
  machineId: z.string().min(1),
  readAt: Instant,
  hourMeter: z.number().nonnegative(),
  /** meter_reset starts a new baseline (the meter was replaced). Other kinds are informational. */
  kind: z.enum(["shift_start", "shift_end", "manual", "meter_reset"]).optional(),
});

export const ExtraChargeSchema = z.object({
  id: z.string().min(1),
  /** Matches a policy extra definition; its label, unit and price are the defaults. */
  code: z.string().min(1),
  label: z.string().optional(),
  unit: z.enum(["flat", "per_day", "per_unit"]).optional(),
  quantity: z.number().positive().optional(),
  unitPriceCents: Cents.optional(),
  /** per_day extras use this machine's billed days; without it, the longest slot's. */
  machineId: z.string().optional(),
  /** When set, flat and per_unit extras are billed only in the period containing this instant. */
  at: Instant.optional(),
});

export const AdjustmentSchema = z.object({
  id: z.string().min(1),
  amountCents: SignedCents,
  reason: z.string().min(1),
});

const isTimeZone = (tz: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

export const BillingInputSchema = z.object({
  contractId: z.string().min(1),
  policy: PolicySchema,
  machines: z.array(ContractMachineSchema).min(1),
  downtime: z.array(DowntimeEventSchema).default([]),
  readings: z.array(UsageReadingSchema).default([]),
  extras: z.array(ExtraChargeSchema).default([]),
  adjustments: z.array(AdjustmentSchema).default([]),
  /** Half-open [start, end). */
  period: z
    .object({ start: Instant, end: Instant })
    .refine((p) => Date.parse(p.start) < Date.parse(p.end), { message: "period.start must be before period.end" }),
  timezone: z.string().refine(isTimeZone, { message: "Unknown IANA time zone" }),
  holidays: z.array(LocalDate).default([]),
});

export type BillingInput = z.output<typeof BillingInputSchema>;
export type BillingInputRaw = z.input<typeof BillingInputSchema>;
export type ContractMachine = z.output<typeof ContractMachineSchema>;
export type DowntimeEvent = z.output<typeof DowntimeEventSchema>;
export type UsageReading = z.output<typeof UsageReadingSchema>;
export type ExtraCharge = z.output<typeof ExtraChargeSchema>;
export type Adjustment = z.output<typeof AdjustmentSchema>;

export type LineCode =
  | "rental"
  | "usage"
  | "minimum"
  | "downtime_credit"
  | "downtime_info"
  | "overtime"
  | "extra"
  | "adjustment";

export type LineUnit = "hour" | "day" | "week" | "month" | "unit" | "flat";

export interface BillingLine {
  code: LineCode;
  machineId: string | null;
  quantity: number;
  unit: LineUnit;
  unitPriceCents: number;
  amountCents: number;
  explanation_es: string;
  explanation_en: string;
}

export type WarningCode =
  | "DOWNTIME_PENDING_CONFIRMATION"
  | "DOWNTIME_DISPUTED"
  | "DOWNTIME_OPEN"
  | "DOWNTIME_UNKNOWN_REASON"
  | "DOWNTIME_UNKNOWN_MACHINE"
  | "MISSING_READINGS"
  | "METER_DECREASED"
  | "MINIMUM_UNIT_UNSUPPORTED"
  | "CREDIT_PRICE_LIMITED"
  | "UNKNOWN_EXTRA"
  | "NEGATIVE_TOTAL_CLAMPED";

export interface BillingWarning {
  code: WarningCode;
  machineId?: string;
  refId?: string;
  message_es: string;
  message_en: string;
}

export interface BillingResult {
  contractId: string;
  period: { start: string; end: string };
  lines: BillingLine[];
  /** Pre-tax amount. */
  subtotalCents: number;
  taxCents: number;
  totalCents: number;
  taxRatePct: number;
  pricesIncludeTax: boolean;
  warnings: BillingWarning[];
  engineVersion: string;
}
