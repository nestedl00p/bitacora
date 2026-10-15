import { type Policy, type PolicyInput, PolicySchema, type Rates } from "./schema.js";

export type PresetId = "por_dia" | "mejor_tarifa" | "por_horas" | "turno_horas_extra";

export interface Preset {
  id: PresetId;
  name_es: string;
  name_en: string;
  description_es: string;
  description_en: string;
  /** Sample prices; the owner replaces them when choosing the preset. */
  policy: PolicyInput;
}

const base = { schemaVersion: 1 as const };

export const PRESETS: readonly Preset[] = [
  {
    id: "por_dia",
    name_es: "Por día",
    name_en: "Daily",
    description_es: "Solo tarifa diaria, sin tope semanal ni mensual; redondeo a medio día.",
    description_en: "Day rate only, no weekly or monthly cap; rounds up to half days.",
    policy: { ...base, name: "Por día", rates: { day: 15_000 }, cascade: false, rounding: "half_day_up" },
  },
  {
    id: "mejor_tarifa",
    name_es: "Mejor tarifa",
    name_en: "Best rate",
    description_es: "Tarifas por día, semana y mes; el cliente siempre paga la combinación más baja.",
    description_en: "Day, week and month rates; the customer always pays the cheapest combination.",
    policy: { ...base, name: "Mejor tarifa", rates: { day: 15_000, week: 75_000, month: 240_000 }, cascade: true },
  },
  {
    id: "por_horas",
    name_es: "Por horas",
    name_en: "Hourly",
    description_es: "Cobro por horas de horómetro, mínimo 4 horas.",
    description_en: "Billed by hour-meter hours, 4-hour minimum.",
    policy: { ...base, name: "Por horas", rates: { hour: 2_500 }, minimum: { unit: "hour", value: 4 }, rounding: "prorate" },
  },
  {
    id: "turno_horas_extra",
    name_es: "Turno con horas extra",
    name_en: "Shift with overtime",
    description_es: "Día, semana y mes con 8/40/160 horas incluidas; horas extra a 1.5×.",
    description_en: "Day, week and month with 8/40/160 hours included; overtime at 1.5×.",
    policy: {
      ...base,
      name: "Turno con horas extra",
      rates: { day: 15_000, week: 75_000, month: 240_000 },
      cascade: true,
      usage: { hoursPerDay: 8, hoursPerWeek: 40, hoursPerMonth: 160, overtimeMultiplier: 1.5 },
    },
  },
];

/** A validated preset policy, optionally with the owner's own prices. */
export function presetPolicy(id: PresetId, rates?: Rates): Policy {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error(`Unknown preset ${id}`);
  return PolicySchema.parse({ ...preset.policy, rates: rates ?? preset.policy.rates });
}
