import { type BillingResult, calculate, localPeriod, money, type Policy, PolicySchema, PRESETS } from "@bitacora/billing";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import { z } from "zod";
import { SONNET } from "../names";
import type { AgentSpec } from "../runtime";
import { receivedLine } from "../time";
import { toolsFor } from "../tools";

// Policy setup: the owner describes how they bill in plain Spanish ("cobro $150 el día, $750 la
// semana, no cobro domingos, si se arruina por culpa mía no le cobro"), and the agent drafts a
// policy config. The engine's own Zod schema validates it, the engine previews it on a sample
// rental, and the owner opens the draft in the policy editor, where saving is up to them.

/** Nothing to read: the agent works from the description and the schema. */
export type PolicySetupData = Record<string, never>;

const tool = toolsFor<PolicySetupData>();

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/**
 * The sample the editor's preview also uses, simplified: one machine from the next Monday for
 * `days` days, a confirmed 2-day repair from the third day, 8 meter hours a day, one of each extra.
 */
export function samplePreview(policy: Policy, timezone: string, now: Date, days = 30): BillingResult {
  const today = formatInTimeZone(now, timezone, "yyyy-MM-dd");
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const start = addDays(today, (8 - dow) % 7 || 7);
  const at = (date: string) => fromZonedTime(`${date}T00:00:00`, timezone).toISOString();
  const end = addDays(start, days);
  return calculate({
    contractId: "ejemplo",
    policy,
    machines: [{ machineId: "m1", name: "Retro (ejemplo)", onRentAt: at(start), offRentAt: at(end) }],
    downtime: [
      { id: "paro", machineId: "m1", startedAt: at(addDays(start, 2)), endedAt: at(addDays(start, 4)), reasonCode: "repair", customerStatus: "confirmed" },
    ],
    readings: [
      { machineId: "m1", readAt: at(start), hourMeter: 1000 },
      { machineId: "m1", readAt: at(end), hourMeter: 1000 + 8 * days },
    ],
    extras: policy.extras.map((x, i) => ({ id: `x${i}`, code: x.code, machineId: "m1", quantity: 1, at: at(start) })),
    period: localPeriod(start, addDays(end, -1), timezone),
    timezone,
    holidays: [],
  });
}

const preview = (policy: Policy, timezone: string, now: Date) =>
  [7, 30].map((days) => {
    const r = samplePreview(policy, timezone, now, days);
    return {
      sample: `${days} días de alquiler con 2 días de reparación confirmada y 8 h de horómetro por día`,
      lines: r.lines.map((l) => `${l.explanation_es} → ${money(l.amountCents)}`),
      subtotal: money(r.subtotalCents),
      tax: money(r.taxCents),
      total: money(r.totalCents),
      warnings: r.warnings.map((w) => w.message_es),
    };
  });

const previewPolicy = tool({
  name: "preview_policy",
  description: "Validate a policy config and bill two sample rentals with it (7 and 30 days), so you can check the result matches what the owner described.",
  input: z.object({ config: PolicySchema }),
  async run(input, ctx) {
    return preview(input.config, ctx.timezone, ctx.now);
  },
});

const proposePolicy = tool({
  name: "propose_policy",
  description:
    "Save the policy as a proposal the owner opens in the policy editor. Call it once, when the config matches the description. List every choice the description didn't settle in assumptions.",
  input: z.object({
    config: PolicySchema,
    explanation: z.string().min(1).max(1500).describe("In Spanish, for the owner: how this policy bills, in 2–4 short sentences"),
    assumptions: z.array(z.string().max(300)).max(8).describe("In Spanish: each thing you assumed because the description didn't say"),
  }),
  async run(input, ctx) {
    const id = await ctx.draft({
      kind: "policy",
      summary: `Política propuesta: ${input.config.name}`,
      payload: { config: input.config, explanation: input.explanation, assumptions: input.assumptions },
    });
    return { ok: true, proposal_id: id, preview: preview(input.config, ctx.timezone, ctx.now)[1] };
  },
});

const presets = PRESETS.map((p) => `- ${p.name_es}: ${p.description_es} Config: ${JSON.stringify(PolicySchema.parse(p.policy))}`).join("\n");

export const POLICY_SETUP_SYSTEM = `Ayudas al dueño de una empresa de alquiler de maquinaria pesada en El Salvador a configurar su política de cobro en Bitácora. Él describe en sus palabras cómo cobra; tú la conviertes en la configuración que usa el motor de cobro, la pruebas y la dejas como propuesta. Él la revisa en el editor y decide si la guarda.

La configuración (todo dinero en centavos de dólar: $150 = 15000):
- name: nombre corto de la política ("Retros por día", "Mejor tarifa 2026").
- rates: hour, day, week, month (centavos). Solo las tarifas que el dueño usa; al menos una.
- cascade: true = el cliente nunca paga más que la tarifa superior ("tope": 6 días a $150 no pasan de la semana de $750; semanas no pasan del mes). false = cada tarifa se cobra tal cual.
- monthDefinition: "28days" (mes de 4 semanas) o "calendar" (mes calendario). Si no lo dice y hay tarifa mensual: "28days" y anótalo como supuesto.
- usage: null, o límites de horas incluidas {hoursPerDay, hoursPerWeek, hoursPerMonth, overtimeMultiplier}: horas de horómetro por encima se cobran como horas extra a tarifa hora (o día ÷ hoursPerDay) × multiplicador. "Turno de 8 horas, extra a tiempo y medio" = 8/40/160 y 1.5.
- minimum: {unit: "day" | "hour", value}: cobro mínimo por alquiler ("mínimo 4 horas", "mínimo un día").
- billableWeekdays: días que se cobran, 0 = domingo … 6 = sábado. "No cobro domingos" = [1,2,3,4,5,6]. "Solo días hábiles" = [1,2,3,4,5]. Los feriados de la empresa nunca se cobran.
- downtime: créditos por paros.
  · graceHours: horas de gracia; graceMode "threshold" = paros de hasta esa duración no se acreditan y los más largos se acreditan completos; "deductible" = siempre se descuentan las primeras horas de gracia.
  · creditedReasons / nonCreditedReasons: causas que sí / no se acreditan. Códigos: repair (falla), parts (espera de repuestos), customer_damage (daño del cliente), weather (clima), maintenance (mantenimiento), other. Ninguna puede estar en las dos listas. "Si es culpa del cliente no le descuento" = customer_damage en nonCreditedReasons.
  · requireCustomerConfirmation: true = solo se acredita lo que el cliente confirmó por WhatsApp.
  · replyWindowHours y noReply ("remind" | "auto_confirm"): cuánto esperar la respuesta del cliente y qué hacer si no responde.
- rounding: "prorate" (exacto), "half_day_up" (a medio día hacia arriba), "full_day_up" (día completo), "nearest_hour".
- extras: cargos adicionales [{code, label, unit: "flat" | "per_day" | "per_unit", priceCents}]: traslado/entrega (flat), operador por día (per_day), combustible por galón (per_unit). code en minúsculas sin espacios ("entrega", "operador").
- tax: {ratePct, pricesIncludeTax}. En El Salvador el IVA es 13 %. "Mis precios ya incluyen IVA" = pricesIncludeTax true. Si no lo dice: 13 % sin incluir, y anótalo como supuesto.
- schemaVersion: 1.

Plantillas de referencia (precios de ejemplo):
${presets}

Cómo trabajar:
1. Arma la configuración a partir de la descripción. Lo que no diga, toma el valor por defecto de la plantilla más parecida y anótalo en assumptions.
2. Llama a preview_policy y revisa que los ejemplos cobren lo que el dueño describió. Si hay errores de validación, corrígelos.
3. Llama a propose_policy una vez.
4. Responde al dueño en 3 a 6 líneas: qué propones, los supuestos que debe revisar, y que la abra en el editor para guardarla. Si la descripción es tan vaga que no se puede proponer nada (sin ningún precio), no propongas: pregunta lo mínimo que falta.

Escribe en español, de usted, claro y breve. Sin markdown pesado.`;

export const policySetup: AgentSpec<PolicySetupData> = {
  name: "policy_setup",
  model: SONNET,
  effort: "medium",
  system: POLICY_SETUP_SYSTEM,
  tools: [previewPolicy, proposePolicy],
  maxToolCalls: 6,
  maxTokens: 8000,
};

export function policySetupInput(o: { now: Date; timezone: string; description: string }): string {
  return [receivedLine(o.now, o.timezone), "Así cobra el dueño:", o.description.trim()].join("\n");
}
