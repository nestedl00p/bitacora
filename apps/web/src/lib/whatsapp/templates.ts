import { money } from "@bitacora/billing";
import { z } from "zod";
import messages from "../../../messages/es.json";
import { formatDate, formatDuration, formatEndDate, formatHours, formatLocalDate } from "../format";

// Every WhatsApp message the app sends. A notification row stores the message key and raw
// values; this turns them into what Meta sends. Messages the business starts (prompts,
// reminders, owner alerts) must be templates pre-approved by Meta: the `meta` entries below
// are what to submit (category Utilidad, language Spanish). Replies within 24 hours of the
// customer's own message can be plain text.

export const LANGUAGE = "es";

/** Quick-reply buttons on downtime prompts; their payload says which prompt was answered. */
export const PROMPT_BUTTONS = ["Confirmar", "No estoy de acuerdo"] as const;
export const promptPayload = (notificationId: string, answer: "confirm" | "dispute") =>
  `dt:${notificationId}:${answer === "confirm" ? "c" : "d"}`;

export interface MetaTemplate {
  name: string;
  body: string;
  buttons?: readonly string[];
  /** One example value per {{n}}, for the approval form. */
  example: string[];
}

export const META_TEMPLATES = {
  downtime_opened: {
    name: "bitacora_paro_inicio",
    body: "Hola, {{1}}. {{2}} registró que la máquina {{3}} se detuvo el {{4}}. Causa: {{5}}. ¿Está de acuerdo con este registro?",
    buttons: PROMPT_BUTTONS,
    example: ["Constructora El Roble", "Alquileres Demo", "Retro 3", "12 oct, 09:30", "Reparación"],
  },
  downtime_closed: {
    name: "bitacora_paro_fin",
    body: "Hola, {{1}}. La máquina {{2}} de {{3}} volvió a operar el {{4}}. Estuvo detenida desde el {{5}} ({{6}}). Causa: {{7}}. ¿Está de acuerdo con este registro?",
    buttons: PROMPT_BUTTONS,
    example: ["Constructora El Roble", "Retro 3", "Alquileres Demo", "14 oct, 16:00", "12 oct, 09:30", "2 d 6 h", "Reparación"],
  },
  downtime_corrected: {
    name: "bitacora_paro_corregido",
    body: "Hola, {{1}}. {{2}} corrigió el registro del paro de la máquina {{3}}: detenida desde el {{4}} hasta {{5}}. Causa: {{6}}. ¿Está de acuerdo con el registro corregido?",
    buttons: PROMPT_BUTTONS,
    example: ["Constructora El Roble", "Alquileres Demo", "Retro 3", "12 oct, 11:00", "14 oct, 16:00", "Reparación"],
  },
  downtime_reminder: {
    name: "bitacora_paro_recordatorio",
    body: "Hola, {{1}}. Seguimos esperando su respuesta sobre el paro de la máquina {{2}} de {{3}}: detenida desde el {{4}} hasta {{5}}. Causa: {{6}}. ¿Está de acuerdo con este registro?",
    buttons: PROMPT_BUTTONS,
    example: ["Constructora El Roble", "Retro 3", "Alquileres Demo", "12 oct, 09:30", "14 oct, 16:00", "Reparación"],
  },
  payment_overdue: {
    name: "bitacora_pago_vencido",
    body: "Hola, {{1}}. Le recordamos que el cobro de {{2}} por {{3}} venció el {{4}}. Saldo pendiente: {{5}}. Si ya realizó el pago, por favor ignore este mensaje.",
    example: ["Ing. Martínez", "Alquileres Demo", "el alquiler del 1 al 31 oct 2026", "8 nov 2026", "$475.50"],
  },
  contract_ending: {
    name: "bitacora_contrato_termina",
    body: "Hola, {{1}}. Le recordamos que el alquiler de {{2}} con {{3}} termina el {{4}}. Si necesita extenderlo, comuníquese con nosotros.",
    example: ["Ing. Martínez", "Compactadora 1", "Alquileres Demo", "24 oct 2026"],
  },
  owner_alert: {
    name: "bitacora_aviso",
    body: "Aviso de Bitácora para {{1}}: {{2}}. Puede revisarlo en {{3}} cuando le sea posible.",
    example: ["Alquileres Demo", "Constructora El Roble no está de acuerdo con el paro de Retro 3 (12 oct, 09:30 – 14 oct, 16:00)", "https://app.example.com/paros/123"],
  },
  owner_digest: {
    name: "bitacora_resumen_diario",
    body: "Buenos días. Resumen de Bitácora para {{1}}: {{2}}. Vea los detalles en {{3}} cuando le sea posible.",
    example: ["Alquileres Demo", "1 paro en disputa (Retro 3); Retro 1: servicio vencido", "https://app.example.com/atencion"],
  },
} as const satisfies Record<string, MetaTemplate>;

const TEXTS = {
  reply_confirmed: (org: string) => `Gracias. Registramos su confirmación. — ${org}`,
  reply_disputed: (org: string) =>
    `Gracias por avisarnos. Registramos que no está de acuerdo. Si quiere, escriba aquí qué no es correcto y se lo pasaremos a ${org}.`,
  reply_note: (org: string) => `Gracias, recibimos su comentario. ${org} se comunicará con usted.`,
  reply_outdated: () =>
    "Ese mensaje ya no está vigente: el registro cambió y le enviamos la versión actualizada. Por favor responda al mensaje más reciente.",
} as const;

/** What an agent wrote back to someone who messaged us: always inside their 24-hour window. */
const AgentReplyPayload = z.object({ body: z.string().min(1) });

/** WhatsApp's limit for a text message body. */
const TEXT_MAX = 4096;

export type TemplateKey = keyof typeof META_TEMPLATES;
export type TextKey = keyof typeof TEXTS | "agent_reply";
export type MessageKey = TemplateKey | TextKey;

export const DOWNTIME_PROMPTS = ["downtime_opened", "downtime_closed", "downtime_corrected", "downtime_reminder"] as const;
export const isDowntimePrompt = (key: string): key is (typeof DOWNTIME_PROMPTS)[number] => (DOWNTIME_PROMPTS as readonly string[]).includes(key);

// ── Payloads (what the notification row stores) ──────────────────────────────
const Iso = z.string().refine((s) => !Number.isNaN(Date.parse(s)), "not a date");
const Base = z.object({ org: z.string().min(1), timezone: z.string().default("America/El_Salvador") });

export const DowntimePayload = Base.extend({
  event_id: z.string(),
  machine: z.string(),
  customer: z.string(),
  started_at: Iso,
  ended_at: Iso.nullable(),
  reason_code: z.string(),
});
export type DowntimePayload = z.infer<typeof DowntimePayload>;

export const PaymentPayload = Base.extend({
  customer: z.string(),
  amount_cents: z.number().int().positive(),
  due_on: z.iso.date(),
  period_start: Iso,
  period_end: Iso,
  reference: z.string().nullable().optional(),
});
export type PaymentPayload = z.infer<typeof PaymentPayload>;

export const ContractEndingPayload = Base.extend({
  customer: z.string(),
  machines: z.array(z.string()).min(1),
  end_at: Iso,
});
export type ContractEndingPayload = z.infer<typeof ContractEndingPayload>;

export const OwnerAlertPayload = z.discriminatedUnion("kind", [
  Base.extend({
    kind: z.literal("dispute"),
    event_id: z.string(),
    machine: z.string(),
    customer: z.string(),
    started_at: Iso,
    ended_at: Iso.nullable(),
  }),
  Base.extend({
    kind: z.literal("handoff"),
    draft_id: z.string(),
    customer: z.string(),
    question: z.string(),
  }),
  Base.extend({
    kind: z.literal("maintenance_overdue"),
    machine_id: z.string().optional(),
    machine: z.string(),
    schedule: z.string(),
    overdue_hours: z.number(),
    hour_meter: z.number(),
  }),
]);
export type OwnerAlertPayload = z.infer<typeof OwnerAlertPayload>;

export const DigestPayload = Base.extend({ items: z.array(z.string()).min(1) });
export type DigestPayload = z.infer<typeof DigestPayload>;

const ReplyPayload = z.object({ org: z.string().nullish() });

// ── Rendering ─────────────────────────────────────────────────────────────────
export type Outbound =
  | { kind: "template"; key: TemplateKey; name: string; params: string[]; buttonPayloads: string[]; preview: string }
  | { kind: "text"; key: TextKey; body: string; preview: string };

/** A notification that can never be sent as stored (unknown key or malformed payload). */
export class RenderError extends Error {}

/**
 * Template parameters can't hold newlines, tabs or more than four spaces in a row, and can't
 * be empty; Meta rejects the whole message otherwise.
 */
export function param(value: string, max = 300): string {
  const clean = value.replace(/\s+/g, " ").trim();
  if (clean === "") return "—";
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/**
 * "12 oct, 14:30": a 24-hour clock, because the 12-hour one ends in "p. m." and a template
 * period right after it would print "p. m.." (Meta fills the parameters, so it can't be fixed after).
 */
export function messageTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(
    new Date(iso),
  );
}

const reasons = messages.downtime.reasons as Record<string, string>;
export const reasonLabel = (code: string) => reasons[code] ?? code;

function fill(body: string, params: string[]): string {
  return body.replace(/\{\{(\d+)\}\}/g, (_, n: string) => params[Number(n) - 1] ?? "");
}

function template(key: TemplateKey, params: string[], buttonPayloads: string[] = []): Outbound {
  const t = META_TEMPLATES[key];
  const clean = params.map((p) => param(p, key === "owner_digest" ? 700 : 300));
  return { kind: "template", key, name: t.name, params: clean, buttonPayloads, preview: fill(t.body, clean) };
}

function parse<T>(schema: z.ZodType<T>, payload: unknown, key: string): T {
  const r = schema.safeParse(payload);
  if (!r.success) throw new RenderError(`${key}: invalid payload (${r.error.issues[0]?.message ?? "?"})`);
  return r.data;
}

/** "hasta 14 oct, 16:00" or, for an event still open, that it's still stopped. */
const until = (p: DowntimePayload) => (p.ended_at ? messageTime(p.ended_at, p.timezone) : "ahora (sigue detenida)");

/** One alert as a sentence, for the owner_alert template and the dashboard. */
export function alertText(p: OwnerAlertPayload): string {
  if (p.kind === "dispute") {
    const span = `${messageTime(p.started_at, p.timezone)} – ${p.ended_at ? messageTime(p.ended_at, p.timezone) : "en curso"}`;
    return `${p.customer} no está de acuerdo con el paro de ${p.machine} (${span})`;
  }
  if (p.kind === "handoff") return `${p.customer} escribió y necesita respuesta: "${p.question}"`;
  return `${p.machine} pasó su ${p.schedule} por ${formatHours(p.overdue_hours)} (horómetro: ${formatHours(p.hour_meter)})`;
}

/** What a notification row turns into on the wire. Throws RenderError when it never can. */
export function render(n: { id: string; template: string; payload: unknown }, ctx: { appUrl: string }): Outbound {
  const key = n.template;
  const buttons = [promptPayload(n.id, "confirm"), promptPayload(n.id, "dispute")];
  switch (key) {
    case "downtime_opened": {
      const p = parse(DowntimePayload, n.payload, key);
      return template(key, [p.customer, p.org, p.machine, messageTime(p.started_at, p.timezone), reasonLabel(p.reason_code)], buttons);
    }
    case "downtime_closed": {
      const p = parse(DowntimePayload, n.payload, key);
      if (!p.ended_at) throw new RenderError(`${key}: the event has no end`);
      return template(
        key,
        [
          p.customer,
          p.machine,
          p.org,
          messageTime(p.ended_at, p.timezone),
          messageTime(p.started_at, p.timezone),
          formatDuration(Date.parse(p.ended_at) - Date.parse(p.started_at)),
          reasonLabel(p.reason_code),
        ],
        buttons,
      );
    }
    case "downtime_corrected": {
      const p = parse(DowntimePayload, n.payload, key);
      return template(key, [p.customer, p.org, p.machine, messageTime(p.started_at, p.timezone), until(p), reasonLabel(p.reason_code)], buttons);
    }
    case "downtime_reminder": {
      const p = parse(DowntimePayload, n.payload, key);
      return template(key, [p.customer, p.machine, p.org, messageTime(p.started_at, p.timezone), until(p), reasonLabel(p.reason_code)], buttons);
    }
    case "payment_overdue": {
      const p = parse(PaymentPayload, n.payload, key);
      const what = p.reference
        ? `el contrato ${p.reference}`
        : `el alquiler del ${formatDate(p.period_start, p.timezone)} al ${formatEndDate(p.period_end, p.timezone)}`;
      return template(key, [p.customer, p.org, what, formatLocalDate(p.due_on, p.timezone), money(p.amount_cents)]);
    }
    case "contract_ending": {
      const p = parse(ContractEndingPayload, n.payload, key);
      return template(key, [p.customer, p.machines.join(", "), p.org, formatEndDate(p.end_at, p.timezone)]);
    }
    case "owner_alert": {
      const p = parse(OwnerAlertPayload, n.payload, key);
      const link =
        p.kind === "dispute" ? `/paros/${p.event_id}` : p.kind === "handoff" ? "/atencion" : p.machine_id ? `/flota/${p.machine_id}` : "/mantenimiento";
      return template(key, [p.org, alertText(p), `${ctx.appUrl}${link}`]);
    }
    case "owner_digest": {
      const p = parse(DigestPayload, n.payload, key);
      return template(key, [p.org, p.items.join("; "), `${ctx.appUrl}/atencion`]);
    }
    case "reply_confirmed":
    case "reply_disputed":
    case "reply_note":
    case "reply_outdated": {
      const org = parse(ReplyPayload, n.payload, key).org ?? "la empresa";
      const body = TEXTS[key](org);
      return { kind: "text", key, body, preview: body };
    }
    case "agent_reply": {
      const body = parse(AgentReplyPayload, n.payload, key).body.slice(0, TEXT_MAX);
      return { kind: "text", key, body, preview: body };
    }
  }
  throw new RenderError(`unknown message: ${key}`);
}

