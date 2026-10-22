import { money } from "@bitacora/billing";
import { z } from "zod";
import { HAIKU, SONNET } from "../names";
import type { AgentSpec, StructuredSpec } from "../runtime";
import { localDate, localToIso, receivedLine, spokenTime } from "../time";
import { toolsFor, ToolError } from "../tools";

// Owner copilot: the owner asks about the business from the dashboard ("¿qué máquinas están
// paradas?", "¿cuánto me debe El Roble?", "¿cuántas horas de paro tuvo la retro 3 este mes?")
// and gets answers from read-only tools that run as the owner (RLS applies). Sonnet for
// questions. The same agent writes the morning digest (Haiku) and spots repeat breakdowns.

export interface CopilotMachine {
  id: string;
  name: string;
  category: string | null;
  status: "available" | "rented" | "down" | "retired";
  customer: string | null;
  hourMeter: number | null;
  /** The schedule closest to due. */
  nextService: { schedule: string; remainingHours: number; status: "ok" | "soon" | "overdue" } | null;
  openDowntime: { startedAt: string; reasonCode: string } | null;
}

export interface CopilotDowntime {
  machineId: string;
  machine: string;
  customer: string | null;
  startedAt: string;
  endedAt: string | null;
  reasonCode: string;
  customerStatus: string;
}

export interface CopilotContract {
  id: string;
  customer: string;
  reference: string | null;
  status: string;
  startAt: string;
  endAt: string | null;
  machines: string[];
  billedCents: number;
  paidCents: number;
  balanceCents: number;
  overdueCents: number;
}

export interface CopilotData {
  machines(): Promise<CopilotMachine[]>;
  /** Downtime overlapping [from, to). */
  downtime(from: string, to: string): Promise<CopilotDowntime[]>;
  /** Readings and services of one machine since `from`. */
  machineLog(machineId: string, from: string): Promise<{
    readings: { readAt: string; hourMeter: number; kind: string }[];
    services: { performedAt: string; hourMeter: number; schedule: string; notes: string | null }[];
  }>;
  contracts(status: "active" | "all"): Promise<CopilotContract[]>;
  /** Payments received in [from, to). */
  payments(from: string, to: string): Promise<{ customer: string; amountCents: number; paidAt: string; method: string }[]>;
}

const tool = toolsFor<CopilotData>();

const REASON_ES: Record<string, string> = {
  repair: "reparación",
  parts: "espera de repuestos",
  customer_damage: "daño del cliente",
  weather: "clima",
  maintenance: "mantenimiento",
  other: "otro",
};

const LocalDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "YYYY-MM-DD");

function range(from: string, to: string, tz: string): [string, string] {
  const a = localToIso(`${from}T00:00`, tz);
  const b = localToIso(`${to}T00:00`, tz);
  if (!a || !b) throw new ToolError("from and to must be dates, YYYY-MM-DD");
  const end = new Date(Date.parse(b) + 86_400_000).toISOString(); // `to` is inclusive
  if (Date.parse(end) <= Date.parse(a)) throw new ToolError("to is before from");
  return [a, end];
}

const fleet = tool({
  name: "fleet_status",
  description: "Every machine: status (available, rented, down), customer it's with, hour meter, the service closest to due, and open downtime.",
  input: z.object({}),
  async run(_, ctx) {
    return (await ctx.data.machines())
      .filter((m) => m.status !== "retired")
      .map((m) => ({
        id: m.id,
        name: m.name,
        category: m.category,
        status: m.status,
        customer: m.customer,
        hour_meter: m.hourMeter,
        next_service: m.nextService && {
          schedule: m.nextService.schedule,
          hours_left: m.nextService.remainingHours,
          status: { ok: "al día", soon: "próximo", overdue: "vencido" }[m.nextService.status],
        },
        stopped_since: m.openDowntime && `${spokenTime(m.openDowntime.startedAt, ctx.timezone)} (${REASON_ES[m.openDowntime.reasonCode] ?? m.openDowntime.reasonCode})`,
      }));
  },
});

const downtimeReport = tool({
  name: "downtime_report",
  description:
    "Downtime between two local dates (inclusive), optionally for one machine: each event, and hours per machine and per reason (open events count up to now or the end of the range).",
  input: z.object({ from: LocalDate, to: LocalDate, machine_id: z.string().nullable() }),
  async run(input, ctx) {
    const [from, to] = range(input.from, input.to, ctx.timezone);
    const end = Math.min(Date.parse(to), ctx.now.getTime());
    const events = (await ctx.data.downtime(from, to)).filter((e) => !input.machine_id || e.machineId === input.machine_id);
    const byMachine = new Map<string, number>();
    const byReason = new Map<string, number>();
    const rows = events.map((e) => {
      const s = Math.max(Date.parse(e.startedAt), Date.parse(from));
      const f = Math.min(e.endedAt ? Date.parse(e.endedAt) : end, end);
      const hours = Math.max(0, Math.round(((f - s) / 3_600_000) * 10) / 10);
      byMachine.set(e.machine, (byMachine.get(e.machine) ?? 0) + hours);
      const reason = REASON_ES[e.reasonCode] ?? e.reasonCode;
      byReason.set(reason, (byReason.get(reason) ?? 0) + hours);
      return {
        machine: e.machine,
        customer: e.customer,
        from: spokenTime(e.startedAt, ctx.timezone),
        until: e.endedAt ? spokenTime(e.endedAt, ctx.timezone) : "sigue detenida",
        reason,
        customer_answer: e.customerStatus,
        hours_in_range: hours,
      };
    });
    const round = (m: Map<string, number>) => Object.fromEntries([...m].map(([k, v]) => [k, Math.round(v * 10) / 10]));
    return { events: rows, hours_by_machine: round(byMachine), hours_by_reason: round(byReason) };
  },
});

const machineLog = tool({
  name: "machine_log",
  description: "One machine's hour-meter readings and services since a local date: hours worked (first to last reading) and the service log.",
  input: z.object({ machine_id: z.string(), from: LocalDate }),
  async run(input, ctx) {
    const machine = (await ctx.data.machines()).find((m) => m.id === input.machine_id);
    if (!machine) throw new ToolError("Unknown machine_id; use an id from fleet_status");
    const [from] = range(input.from, input.from, ctx.timezone);
    const log = await ctx.data.machineLog(machine.id, from);
    const first = log.readings[0];
    const last = log.readings.at(-1);
    return {
      machine: machine.name,
      readings: log.readings.length,
      first: first && { at: spokenTime(first.readAt, ctx.timezone), hour_meter: first.hourMeter },
      last: last && { at: spokenTime(last.readAt, ctx.timezone), hour_meter: last.hourMeter },
      hours_worked: first && last ? Math.round((last.hourMeter - first.hourMeter) * 10) / 10 : null,
      services: log.services.map((s) => ({ date: localDate(s.performedAt, ctx.timezone), hour_meter: s.hourMeter, schedule: s.schedule, notes: s.notes })),
    };
  },
});

const contracts = tool({
  name: "contracts",
  description: "Contracts with their customer, machines, dates, and money: billed, paid, balance and overdue. status active = on rent now; all = also closed ones.",
  input: z.object({ status: z.enum(["active", "all"]) }),
  async run(input, ctx) {
    const list = await ctx.data.contracts(input.status);
    return {
      total_balance: money(list.reduce((s, c) => s + c.balanceCents, 0)),
      total_overdue: money(list.reduce((s, c) => s + c.overdueCents, 0)),
      contracts: list.map((c) => ({
        customer: c.customer,
        reference: c.reference,
        status: c.status,
        start: localDate(c.startAt, ctx.timezone),
        end: c.endAt ? localDate(c.endAt, ctx.timezone) : null,
        machines: c.machines,
        billed: money(c.billedCents),
        paid: money(c.paidCents),
        balance: money(c.balanceCents),
        overdue: money(c.overdueCents),
      })),
    };
  },
});

const payments = tool({
  name: "payments_received",
  description: "Payments recorded between two local dates (inclusive), with the total.",
  input: z.object({ from: LocalDate, to: LocalDate }),
  async run(input, ctx) {
    const [from, to] = range(input.from, input.to, ctx.timezone);
    const list = await ctx.data.payments(from, to);
    return {
      total: money(list.reduce((s, p) => s + p.amountCents, 0)),
      payments: list.map((p) => ({ customer: p.customer, amount: money(p.amountCents), date: localDate(p.paidAt, ctx.timezone), method: p.method })),
    };
  },
});

export const OWNER_COPILOT_SYSTEM = `Eres el copiloto del dueño de una empresa de alquiler de maquinaria pesada en El Salvador, dentro de Bitácora. Respondes sus preguntas sobre su negocio: flota, paros, horas de trabajo, mantenimiento, contratos, cobros y pagos.

Reglas:
1. Responde solo con datos de las herramientas. Consulta antes de dar cifras; nunca inventes ni estimes lo que no sale de ellas. Si no hay herramienta para algo, dilo.
2. Solo lees: no puedes cambiar, registrar ni enviar nada. Si pide hacer algo, dile en qué pantalla de Bitácora se hace (Flota, Mantenimiento, Atención, Contratos, Cobros, Ajustes).
3. Fechas: usa la línea [Ahora: …]. "Este mes" va del día 1 a hoy; "la semana pasada", lunes a domingo anteriores.
4. Cuando compares o sumes, di el período que usaste.

Estilo: directo y breve, de usted, en español. Primero la respuesta, después el detalle mínimo (hasta 8 líneas). Listas cortas con guiones si ayudan. Montos como los dan las herramientas.`;

export const ownerCopilot: AgentSpec<CopilotData> = {
  name: "owner_copilot",
  model: SONNET,
  effort: "low",
  system: OWNER_COPILOT_SYSTEM,
  tools: [fleet, downtimeReport, machineLog, contracts, payments],
  maxToolCalls: 10,
  maxTokens: 6000,
};

export function copilotInput(o: { now: Date; timezone: string; org: string; question: string }): string {
  return [receivedLine(o.now, o.timezone), `Empresa: ${o.org}`, `Pregunta: ${o.question.trim()}`].join("\n");
}

// ── Repeat breakdowns and the morning digest ──────────────────────────────────

/**
 * Machines that broke down (repair or parts) at least `min` times in the last `days` days:
 * the pattern worth a look before the next rental. Pure.
 */
export function repeatBreakdowns(
  events: { machine: string; startedAt: string; reasonCode: string }[],
  now: number,
  opts: { days?: number; min?: number } = {},
): string[] {
  const days = opts.days ?? 30;
  const min = opts.min ?? 3;
  const since = now - days * 86_400_000;
  const counts = new Map<string, number>();
  for (const e of events) {
    if ((e.reasonCode === "repair" || e.reasonCode === "parts") && Date.parse(e.startedAt) >= since && Date.parse(e.startedAt) <= now) {
      counts.set(e.machine, (counts.get(e.machine) ?? 0) + 1);
    }
  }
  return [...counts]
    .filter(([, n]) => n >= min)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([machine, n]) => `${machine} se detuvo por fallas ${n} veces en ${days} días`);
}

export const DigestSchema = z.object({ summary: z.string() });

/** WhatsApp template parameters top out well under Meta's limit at this length. */
export const DIGEST_MAX = 650;

export const DIGEST_SYSTEM = `Escribes el resumen matutino de WhatsApp para el dueño de una empresa de alquiler de maquinaria pesada. Recibes la lista de pendientes del día. Devuelve summary: un solo párrafo en español, sin saltos de línea, de máximo ${DIGEST_MAX} caracteres, que empiece por lo urgente (paros en disputa, mantenimiento vencido, cobros vencidos, fallas repetidas) y agrupe lo demás. Conserva nombres de máquinas y clientes, montos y fechas tal como vienen; no agregues nada que no esté en la lista. Separa los temas con punto y coma.`;

export const digestWriter: StructuredSpec = { name: "owner_copilot", model: HAIKU, effort: "low", system: DIGEST_SYSTEM, maxTokens: 1500 };

export const digestInput = (items: string[]) => `Pendientes:\n${items.map((i) => `- ${i}`).join("\n")}`;

/** The digest summary, or null when it can't stand in for the items (too long, or empty). */
export function acceptDigest(summary: string): string | null {
  const clean = summary.replace(/\s+/g, " ").trim();
  return clean.length > 0 && clean.length <= DIGEST_MAX ? clean : null;
}
