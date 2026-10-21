import { money } from "@bitacora/billing";
import { formatInTimeZone } from "date-fns-tz";
import { formatEndDate, formatHours } from "../format";
import { addDays } from "../time";
import type { ContractEndingPayload, DowntimePayload, OwnerAlertPayload, PaymentPayload } from "../whatsapp/templates";

// The hourly reminders job, minus the database: given what the org looks like right now, what
// to queue, which downtime silence confirms, and what the owner's morning digest says. Every
// queued message has a dedupe key, so running the job again (or every hour) never repeats one.

export const DEFAULTS = {
  /** Open downtime older than this goes in the digest. */
  downtimeOpenDays: 3,
  /** Customers and the digest hear about a contract ending this many days ahead. */
  contractEndingDays: 3,
  /** A customer with an overdue payment is reminded on the first day, then every this many days. */
  paymentReminderDays: 7,
  /** The digest goes out on the first run at or after this local hour (and before noon). */
  digestHour: 7,
  /** Scheduled messages (reminders, alerts, digest) only go out between these local hours. */
  quietUntil: 7,
  quietFrom: 20,
} as const;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface OrgInfo {
  id: string;
  name: string;
  timezone: string;
}

export interface Prompt {
  id: string;
  template: string;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled";
  sentAt: string | null;
  payload: DowntimePayload;
}

export interface DowntimeItem {
  id: string;
  machine: string;
  customer: string | null;
  phone: string | null;
  startedAt: string;
  endedAt: string | null;
  reasonCode: string;
  status: "pending" | "confirmed" | "disputed";
  /** From the policy the machine is billed under. */
  noReply: { afterHours: number; action: "remind" | "auto_confirm" };
  prompts: Prompt[];
}

export interface OverdueRun {
  id: string;
  customer: string;
  phone: string | null;
  /** Local date the payment was due. */
  dueOn: string;
  outstandingCents: number;
  periodStart: string;
  periodEnd: string;
  reference: string | null;
}

export interface EndingContract {
  id: string;
  customer: string;
  phone: string | null;
  endAt: string;
  machines: string[];
}

export interface MachineState {
  id: string;
  name: string;
  hourMeter: number | null;
  dues: { scheduleId: string; name: string; nextDue: number; remaining: number; status: "ok" | "due_soon" | "overdue" }[];
  missing: "missing_start" | "missing_end" | null;
}

export interface ReminderInput {
  org: OrgInfo;
  now: number;
  ownerPhones: string[];
  downtime: DowntimeItem[];
  overdueRuns: OverdueRun[];
  endingContracts: EndingContract[];
  /** Draft billing runs whose period ends today or tomorrow. */
  closingDrafts: { id: string; customer: string }[];
  /** Hour-based contracts with no reading yet this period. */
  hourlyWithoutReadings: { id: string; customer: string }[];
  machines: MachineState[];
  flaggedReadings: number;
  /** Machines breaking down again and again (owner copilot, Phase 8); empty when the org doesn't run it. */
  repeatBreakdowns?: string[];
}

export interface Planned {
  template: string;
  to: string;
  payload: Record<string, unknown>;
  related_id: string | null;
  dedupe_key: string;
}

export interface ReminderPlan {
  notifications: Planned[];
  /** Prompt notification ids whose events silence confirms (public.auto_confirm_downtime). */
  autoConfirm: string[];
  /** The digest lines, whether or not it's digest time. */
  digest: string[];
}

/** Same rule as private.prompt_matches: does a prompt still describe the event? */
export function promptMatches(p: Pick<DowntimePayload, "started_at" | "ended_at" | "reason_code">, e: Pick<DowntimeItem, "startedAt" | "endedAt" | "reasonCode">): boolean {
  return (
    Date.parse(p.started_at) === Date.parse(e.startedAt) &&
    p.reason_code === e.reasonCode &&
    (p.ended_at === null || (e.endedAt !== null && Date.parse(p.ended_at) === Date.parse(e.endedAt)))
  );
}

/** "Retro 3, Retro 1 y 2 más" */
export function names(list: string[], max = 3): string {
  const unique = [...new Set(list)];
  if (unique.length <= max) return unique.join(", ");
  return `${unique.slice(0, max).join(", ")} y ${unique.length - max} más`;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const hours = (h: number) => formatHours(Math.round(h * 10) / 10);

/** Whole local days from `from` to `to` (YYYY-MM-DD). */
function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS);
}

export function planReminders(input: ReminderInput): ReminderPlan {
  const { org, now } = input;
  const tz = org.timezone;
  const today = formatInTimeZone(now, tz, "yyyy-MM-dd");
  const hour = Number(formatInTimeZone(now, tz, "H"));
  const awake = hour >= DEFAULTS.quietUntil && hour < DEFAULTS.quietFrom;
  const base = { org: org.name, timezone: tz };

  const notifications: Planned[] = [];
  const autoConfirm: string[] = [];
  const digest: string[] = [];
  const queue = (p: Planned) => {
    if (awake) notifications.push(p);
  };

  // ── Downtime ────────────────────────────────────────────────────────────────
  const disputed = input.downtime.filter((e) => e.status === "disputed");
  const longOpen = input.downtime.filter((e) => e.endedAt === null && now - Date.parse(e.startedAt) > DEFAULTS.downtimeOpenDays * DAY_MS);
  const unanswered: DowntimeItem[] = [];

  for (const e of input.downtime) {
    if (e.status !== "pending") continue;
    const windowMs = e.noReply.afterHours * HOUR_MS;
    const current = e.prompts.filter((p) => promptMatches(p.payload, e));
    const asked = current
      .filter((p) => p.template !== "downtime_reminder" && p.status === "sent" && p.sentAt)
      .sort((a, b) => Date.parse(b.sentAt!) - Date.parse(a.sentAt!))[0];
    if (!asked) {
      // Nobody could ask (no WhatsApp number, or the message failed): the owner has to.
      const waiting = current.some((p) => p.status === "queued" || p.status === "sending");
      if (!waiting && now - Date.parse(e.endedAt ?? e.startedAt) >= windowMs) unanswered.push(e);
      continue;
    }
    if (now - Date.parse(asked.sentAt!) < windowMs) continue;

    if (e.noReply.action === "auto_confirm") {
      autoConfirm.push(asked.id);
      continue;
    }
    const reminder = current.find((p) => p.template === "downtime_reminder" && p.status !== "cancelled" && p.status !== "failed");
    if (!reminder) {
      if (e.phone) {
        queue({
          template: "downtime_reminder",
          to: e.phone,
          payload: { ...asked.payload, started_at: e.startedAt, ended_at: e.endedAt, reason_code: e.reasonCode } satisfies DowntimePayload,
          related_id: e.id,
          dedupe_key: `downtime_reminder:${asked.id}`,
        });
      }
    } else if (reminder.sentAt && now - Date.parse(reminder.sentAt) >= windowMs) {
      unanswered.push(e);
    }
  }

  if (disputed.length) digest.push(`${count(disputed.length, "paro en disputa", "paros en disputa")} (${names(disputed.map((e) => e.machine))})`);
  if (longOpen.length) {
    digest.push(
      `${count(longOpen.length, "paro abierto", "paros abiertos")} hace más de ${DEFAULTS.downtimeOpenDays} días (${names(longOpen.map((e) => e.machine))})`,
    );
  }
  if (unanswered.length) {
    digest.push(`${count(unanswered.length, "paro sin confirmar", "paros sin confirmar")} por el cliente (${names(unanswered.map((e) => e.machine))})`);
  }

  // ── Payments ────────────────────────────────────────────────────────────────
  const overdue = input.overdueRuns.filter((r) => r.outstandingCents > 0 && r.dueOn < today);
  for (const r of overdue) {
    if (!r.phone) continue;
    const late = daysBetween(r.dueOn, today);
    queue({
      template: "payment_overdue",
      to: r.phone,
      payload: {
        ...base,
        customer: r.customer,
        amount_cents: r.outstandingCents,
        due_on: r.dueOn,
        period_start: r.periodStart,
        period_end: r.periodEnd,
        reference: r.reference,
      } satisfies PaymentPayload,
      related_id: r.id,
      dedupe_key: `payment_overdue:${r.id}:${Math.floor((late - 1) / DEFAULTS.paymentReminderDays)}`,
    });
  }
  if (overdue.length) {
    const total = overdue.reduce((s, r) => s + r.outstandingCents, 0);
    digest.push(`${count(overdue.length, "cobro vencido", "cobros vencidos")} por ${money(total)} (${names(overdue.map((r) => r.customer))})`);
  }

  // ── Contracts ending ────────────────────────────────────────────────────────
  const ending = input.endingContracts.filter((c) => {
    const left = Date.parse(c.endAt) - now;
    return left > 0 && left <= DEFAULTS.contractEndingDays * DAY_MS;
  });
  for (const c of ending) {
    if (c.phone) {
      queue({
        template: "contract_ending",
        to: c.phone,
        payload: { ...base, customer: c.customer, machines: c.machines, end_at: c.endAt } satisfies ContractEndingPayload,
        related_id: c.id,
        dedupe_key: `contract_ending:${c.id}:${c.endAt}`,
      });
    }
    digest.push(`el contrato de ${c.customer} termina el ${formatEndDate(c.endAt, tz)}`);
  }

  if (input.closingDrafts.length) {
    digest.push(
      `${count(input.closingDrafts.length, "borrador de cobro", "borradores de cobro")} por revisar antes del cierre (${names(input.closingDrafts.map((d) => d.customer))})`,
    );
  }
  if (input.hourlyWithoutReadings.length) {
    digest.push(
      `${count(input.hourlyWithoutReadings.length, "contrato por horas", "contratos por horas")} sin lecturas este mes (${names(input.hourlyWithoutReadings.map((c) => c.customer))})`,
    );
  }

  // ── Readings and maintenance ────────────────────────────────────────────────
  const missingStart = input.machines.filter((m) => m.missing === "missing_start");
  const missingEnd = input.machines.filter((m) => m.missing === "missing_end");
  if (missingStart.length) digest.push(`sin lectura de inicio de jornada: ${names(missingStart.map((m) => m.name))}`);
  if (missingEnd.length) digest.push(`sin lectura de fin de jornada: ${names(missingEnd.map((m) => m.name))}`);
  if (input.flaggedReadings > 0) digest.push(`${count(input.flaggedReadings, "lectura", "lecturas")} de horómetro por revisar`);

  const overdueService: string[] = [];
  const soonService: string[] = [];
  for (const m of input.machines) {
    for (const d of m.dues) {
      if (d.status === "overdue") {
        overdueService.push(`${m.name} (${d.name}, pasado por ${hours(-d.remaining)})`);
        // Immediately, once per service cycle: nextDue moves when a service is recorded.
        for (const phone of input.ownerPhones) {
          queue({
            template: "owner_alert",
            to: phone,
            payload: {
              ...base,
              kind: "maintenance_overdue",
              machine_id: m.id,
              machine: m.name,
              schedule: d.name,
              overdue_hours: Math.round(-d.remaining * 10) / 10,
              hour_meter: m.hourMeter ?? d.nextDue - d.remaining,
            } satisfies OwnerAlertPayload,
            related_id: m.id,
            dedupe_key: `maintenance_overdue:${m.id}:${d.scheduleId}:${d.nextDue}:${phone}`,
          });
        }
      } else if (d.status === "due_soon") {
        soonService.push(`${m.name} (faltan ${hours(d.remaining)})`);
      }
    }
  }
  if (overdueService.length) digest.push(`mantenimiento vencido: ${names(overdueService, 4)}`);
  if (soonService.length) digest.push(`mantenimiento próximo: ${names(soonService, 4)}`);
  digest.push(...(input.repeatBreakdowns ?? []));

  // ── The owner's morning digest ──────────────────────────────────────────────
  if (digest.length && hour >= DEFAULTS.digestHour && hour < 12) {
    for (const phone of input.ownerPhones) {
      queue({
        template: "owner_digest",
        to: phone,
        payload: { ...base, items: digest },
        related_id: null,
        dedupe_key: `digest:${today}:${phone}`,
      });
    }
  }

  return { notifications, autoConfirm, digest };
}

/** Local date the job considers "tomorrow" (for billing periods closing). */
export const tomorrowLocal = (now: number, tz: string) => addDays(formatInTimeZone(now, tz, "yyyy-MM-dd"), 1);
