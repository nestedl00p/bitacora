import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { type BillingResult, money } from "@bitacora/billing";
import { createHash } from "node:crypto";
import { z } from "zod";
import { HAIKU } from "../names";
import type { StructuredSpec } from "../runtime";
import { localDate } from "../time";

// Billing reviewer: reads a draft billing run before the owner issues it and notes anything
// worth a second look (open or unanswered downtime, a total far from earlier periods, missing
// readings on an hourly contract, credits larger than usual). Advisory only: the engine's
// numbers are never changed. Runs nightly through the Message Batches API (half price), or on
// demand from the run's page.

export const ReviewSchema = z.object({
  verdict: z.enum(["ok", "check"]).describe("ok when nothing needs a look before issuing"),
  findings: z
    .array(
      z.object({
        severity: z.enum(["info", "warning"]),
        message: z.string().describe("One sentence in Spanish for the owner, naming the machine or line"),
      }),
    )
    .max(6),
});
export type Review = z.infer<typeof ReviewSchema>;

export interface ReviewInput {
  customer: string;
  timezone: string;
  /** The contract's frozen policy, as stored. */
  policyName: string;
  hourly: boolean;
  result: BillingResult;
  /** Totals of this contract's earlier issued runs, newest first, with their period length in days. */
  previous: { totalCents: number; days: number }[];
  /** Downtime touching the period that isn't settled (open, unanswered or disputed). */
  unsettledDowntime: { machine: string; startedAt: string; endedAt: string | null; status: string }[];
  readingsInPeriod: number;
}

export const BILLING_REVIEWER_SYSTEM = `Revisas borradores de cobro de una empresa de alquiler de maquinaria pesada antes de que el dueño los emita. El motor de cobro ya calculó todo; tú no recalculas ni corriges montos. Señalas lo que merece una segunda mirada:
- paros abiertos, sin respuesta del cliente o en desacuerdo que afectan el período (el crédito puede cambiar);
- un total muy distinto de cobros anteriores del mismo contrato para un período similar (más de 30 % arriba o abajo), si hay con qué comparar;
- contrato por horas sin lecturas de horómetro en el período, o con muy pocas;
- créditos por paros mayores a la mitad del alquiler;
- líneas en cero o cantidades raras (0 días, más días que el período);
- advertencias del motor.

verdict "ok" si nada de lo anterior aplica; "check" si hay algo. Máximo 6 hallazgos, los más importantes primero, una oración cada uno en español, nombrando la máquina o la línea. No repitas lo mismo con otras palabras. Sin hallazgos inventados: si todo está bien, findings vacío.`;

export const billingReviewer: StructuredSpec = { name: "billing_reviewer", model: HAIKU, effort: "low", system: BILLING_REVIEWER_SYSTEM, maxTokens: 2000 };

/** Identifies the result a review was made for: a draft recalculated since then needs a new review. */
export const resultFingerprint = (result: unknown) => createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0, 16);

export function reviewInput(r: ReviewInput): string {
  const tz = r.timezone;
  const periodDays = Math.round((Date.parse(r.result.period.end) - Date.parse(r.result.period.start)) / 86_400_000);
  const lines = r.result.lines.map((l) => `- ${l.explanation_es} → ${money(l.amountCents)}`).join("\n");
  const warnings = r.result.warnings.map((w) => `- ${w.message_es}`).join("\n") || "- ninguna";
  const previous = r.previous.length ? r.previous.map((p) => `- ${money(p.totalCents)} por ${p.days} días`).join("\n") : "- ninguno (primer cobro)";
  const downtime = r.unsettledDowntime.length
    ? r.unsettledDowntime
        .map((d) => `- ${d.machine}: desde ${localDate(d.startedAt, tz)}${d.endedAt ? ` hasta ${localDate(d.endedAt, tz)}` : " (sigue abierto)"}, ${d.status}`)
        .join("\n")
    : "- ninguno";
  return `Cliente: ${r.customer}
Política: ${r.policyName}${r.hourly ? " (cobro por horas)" : ""}
Período: ${localDate(r.result.period.start, tz)} a ${localDate(new Date(Date.parse(r.result.period.end) - 1), tz)} (${periodDays} días)

Líneas:
${lines || "- (ninguna)"}
Subtotal ${money(r.result.subtotalCents)}, IVA ${money(r.result.taxCents)}, total ${money(r.result.totalCents)}

Advertencias del motor:
${warnings}

Cobros anteriores emitidos de este contrato (más reciente primero):
${previous}

Paros sin resolver que tocan el período:
${downtime}

Lecturas de horómetro en el período: ${r.readingsInPeriod}`;
}

/** The Message Batches request for one run (non-streaming params; the JSON schema goes inline). */
export function reviewBatchRequest(customId: string, input: ReviewInput) {
  return {
    custom_id: customId,
    params: {
      model: billingReviewer.model,
      max_tokens: billingReviewer.maxTokens!,
      system: billingReviewer.system,
      output_config: {
        effort: billingReviewer.effort,
        format: { type: "json_schema" as const, schema: zodOutputFormat(ReviewSchema).schema },
      },
      messages: [{ role: "user" as const, content: reviewInput(input) }],
    },
  };
}

/** A review's findings as the one-line summary on the draft. */
export const reviewSummary = (r: Review) =>
  r.verdict === "ok" || r.findings.length === 0 ? "Revisión: sin observaciones" : `Revisión: ${r.findings.length === 1 ? "1 observación" : `${r.findings.length} observaciones`}`;
