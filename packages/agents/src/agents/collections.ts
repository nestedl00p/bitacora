import { money } from "@bitacora/billing";
import { z } from "zod";
import { HAIKU } from "../names";
import type { StructuredSpec } from "../runtime";

// Collections: for a customer with overdue bills, drafts a reminder in the owner's voice and,
// when the owner allows it in Ajustes, a payment plan within the owner's limits. The owner
// reads the draft and sends it from their own WhatsApp (a business-initiated free-text message
// would need a Meta template). Plans outside the limits are dropped by code, not trusted.

export const CollectionSchema = z.object({
  message: z.string().describe("The WhatsApp message in Spanish, without the payment plan"),
  paymentPlan: z
    .object({
      installments: z.array(z.object({ dueOn: z.string().describe("YYYY-MM-DD"), amountCents: z.number().int() })),
      rationale: z.string().describe("For the owner, in Spanish: why this plan"),
    })
    .nullable()
    .describe("Only when the customer's history suggests it helps and the limits allow it; otherwise null"),
});
export type Collection = z.infer<typeof CollectionSchema>;

export interface CollectionInput {
  org: string;
  customer: string;
  today: string;
  overdue: { number: number; dueOn: string; outstandingCents: number; period: string }[];
  /** How this customer has paid before. */
  history: { issuedRuns: number; paidOnTime: number; averageDaysLate: number | null; lastPaymentOn: string | null };
  limits: { maxInstallments: number; maxDays: number };
}

export const COLLECTIONS_SYSTEM = `Redactas recordatorios de cobro para una empresa de alquiler de maquinaria pesada en El Salvador. El dueño los revisa y los envía desde su WhatsApp a clientes que conoce (constructoras, ingenieros): la relación importa más que un pago.

El mensaje:
- De usted, cordial y directo, en nombre de la empresa; 3 a 5 líneas, sin markdown.
- Menciona cada cobro vencido por su número, el saldo pendiente con el formato dado ($1,234.56) y desde cuándo venció.
- Tono según el historial: si suele pagar a tiempo, un recordatorio amable ("quizás se le pasó"); si se atrasa seguido o lleva más de 30 días, más firme, pidiendo una fecha de pago concreta. Nunca amenazas, recargos ni consecuencias que el dueño no dijo.
- Cierra pidiendo que confirme la fecha de pago o que avise si ya pagó.
- No incluyas datos bancarios ni el plan de pagos en el mensaje (el plan va aparte).

paymentPlan: solo si los límites lo permiten (máximo de cuotas ≥ 2) y el saldo es grande para el cliente o lleva atraso largo; si no, null. Reglas estrictas: entre 2 y el máximo de cuotas; las cuotas suman exactamente el saldo total vencido (en centavos); la primera vence hoy o después; la última dentro del máximo de días desde hoy; fechas en orden.`;

export const collections: StructuredSpec = { name: "collections", model: HAIKU, effort: "low", system: COLLECTIONS_SYSTEM, maxTokens: 2000 };

export function collectionInput(c: CollectionInput): string {
  const total = c.overdue.reduce((s, r) => s + r.outstandingCents, 0);
  const runs = c.overdue.map((r) => `- Cobro N.º ${r.number} (${r.period}): vence ${r.dueOn}, pendiente ${money(r.outstandingCents)}`).join("\n");
  const h = c.history;
  return `Empresa: ${c.org}
Cliente: ${c.customer}
Hoy: ${c.today}
Cobros vencidos:
${runs}
Saldo vencido total: ${money(total)} (${total} centavos)
Historial: ${h.issuedRuns} cobros emitidos, ${h.paidOnTime} pagados a tiempo${h.averageDaysLate !== null ? `, atraso promedio ${h.averageDaysLate} días` : ""}${h.lastPaymentOn ? `, último pago ${h.lastPaymentOn}` : ", sin pagos registrados"}
Límites del dueño para planes de pago: máximo ${c.limits.maxInstallments} cuotas en ${c.limits.maxDays} días${c.limits.maxInstallments < 2 ? " (no ofrecer planes)" : ""}`;
}

const addDays = (date: string, n: number) => {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

/** Why a proposed plan breaks the owner's limits, or null when it's within them. */
export function planProblem(plan: NonNullable<Collection["paymentPlan"]>, c: CollectionInput): string | null {
  const total = c.overdue.reduce((s, r) => s + r.outstandingCents, 0);
  const n = plan.installments.length;
  if (c.limits.maxInstallments < 2) return "los planes de pago están desactivados";
  if (n < 2 || n > c.limits.maxInstallments) return `${n} cuotas (máximo ${c.limits.maxInstallments})`;
  if (plan.installments.some((i) => !/^\d{4}-\d{2}-\d{2}$/.test(i.dueOn) || i.amountCents <= 0)) return "cuotas inválidas";
  if (plan.installments.reduce((s, i) => s + i.amountCents, 0) !== total) return "las cuotas no suman el saldo";
  const dates = plan.installments.map((i) => i.dueOn);
  if (dates.some((d, i) => i > 0 && d <= dates[i - 1]!)) return "fechas fuera de orden";
  if (dates[0]! < c.today) return "la primera cuota vence antes de hoy";
  if (dates.at(-1)! > addDays(c.today, c.limits.maxDays)) return `la última cuota pasa de ${c.limits.maxDays} días`;
  return null;
}

/** The plan as text to append to the message when the owner sends it. */
export const planText = (plan: NonNullable<Collection["paymentPlan"]>) =>
  `Si le ayuda, podemos dividirlo en ${plan.installments.length} pagos: ${plan.installments.map((i) => `${money(i.amountCents)} el ${i.dueOn}`).join("; ")}.`;
