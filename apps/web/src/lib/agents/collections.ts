import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { type CollectionInput, CollectionSchema, collectionInput, collections, planProblem, planText, runStructured } from "@bitacora/agents";
import type { Database, Json } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { runDates } from "../billing/period";
import { formatLocalDate } from "../format";
import { isoToLocalDate, todayLocal } from "../time";
import { agentHost } from "./host";

// Collections: one reminder draft per customer with overdue bills, from Cobros. The owner
// reads it and sends it from their own WhatsApp (wa.me link). A payment plan is offered only
// within the limits set in Ajustes → Asistentes; one outside them is dropped here.

type Db = SupabaseClient<Database>;

const check = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

/** At most this many customers per click: each one is a model call. */
const MAX_PER_RUN = 10;
const DAY = 86_400_000;

export interface PrepareResult {
  drafted: number;
  skipped: number;
  capped: boolean;
}

/** Drafts reminders for customers with overdue bills who don't already have one waiting. The caller has checked the user is an owner. */
export async function prepareCollections(db: Db, orgId: string, userId: string): Promise<PrepareResult> {
  const org = check(await db.from("orgs").select("name, timezone, payment_plan_max_installments, payment_plan_max_days").eq("id", orgId).single());
  const tz = org.timezone;
  const today = todayLocal(tz);
  const overdue = check(
    await db.from("billing_run_balances").select("billing_run_id, contract_id, outstanding_cents, due_on").eq("org_id", orgId).gt("outstanding_cents", 0).lt("due_on", today),
  );
  const out: PrepareResult = { drafted: 0, skipped: 0, capped: false };
  if (!overdue.length) return out;

  const runs = check(
    await db
      .from("billing_runs")
      .select("id, number, contract_id, period_start, period_end, due_on, contracts(customer_id, customers(id, name, phone_whatsapp))")
      .eq("org_id", orgId)
      .eq("status", "issued"),
  );
  const runById = new Map(runs.map((r) => [r.id, r]));
  const waiting = new Set(
    check(await db.from("agent_drafts").select("related_id").eq("org_id", orgId).eq("kind", "collection_message").eq("status", "pending")).map((d) => d.related_id),
  );

  // One reminder per customer, covering all their overdue bills.
  const byCustomer = new Map<string, { name: string; phone: string | null; items: typeof overdue }>();
  for (const b of overdue) {
    const customer = runById.get(b.billing_run_id!)?.contracts?.customers;
    if (!customer) continue;
    const entry = byCustomer.get(customer.id) ?? { name: customer.name, phone: customer.phone_whatsapp, items: [] };
    entry.items.push(b);
    byCustomer.set(customer.id, entry);
  }

  const client = new Anthropic();
  const host = agentHost(db, { orgId, timezone: tz, source: `user:${userId}` });
  for (const [customerId, c] of byCustomer) {
    if (waiting.has(customerId)) {
      out.skipped++;
      continue;
    }
    if (out.drafted >= MAX_PER_RUN) break;

    // How this customer has paid before: runs fully paid, and how late.
    const theirRuns = runs.filter((r) => r.contracts?.customer_id === customerId);
    const [{ data: balances }, { data: payments }] = await Promise.all([
      db.from("billing_run_balances").select("billing_run_id, outstanding_cents, due_on").in("billing_run_id", theirRuns.map((r) => r.id)),
      db.from("payments").select("billing_run_id, paid_at").eq("org_id", orgId).in("contract_id", [...new Set(theirRuns.map((r) => r.contract_id))]).order("paid_at"),
    ]);
    const lateness = (balances ?? [])
      .filter((b) => (b.outstanding_cents ?? 0) === 0)
      .map((b) => {
        const last = (payments ?? []).filter((p) => p.billing_run_id === b.billing_run_id).at(-1);
        return last ? Math.max(0, Math.round((Date.parse(`${isoToLocalDate(last.paid_at, tz)}T00:00:00Z`) - Date.parse(`${b.due_on}T00:00:00Z`)) / DAY)) : null;
      })
      .filter((d): d is number => d !== null);
    const lastPayment = (payments ?? []).at(-1);

    const input: CollectionInput = {
      org: org.name,
      customer: c.name,
      today,
      overdue: c.items
        .map((b) => {
          const run = runById.get(b.billing_run_id!)!;
          const { from, to } = runDates(run.period_start, run.period_end, tz);
          return { number: run.number!, dueOn: b.due_on!, outstandingCents: b.outstanding_cents ?? 0, period: `${formatLocalDate(from, tz)} – ${formatLocalDate(to, tz)}` };
        })
        .sort((a, b) => a.dueOn.localeCompare(b.dueOn)),
      history: {
        issuedRuns: theirRuns.length,
        paidOnTime: lateness.filter((d) => d === 0).length,
        averageDaysLate: lateness.length ? Math.round(lateness.reduce((s, d) => s + d, 0) / lateness.length) : null,
        lastPaymentOn: lastPayment ? isoToLocalDate(lastPayment.paid_at, tz) : null,
      },
      limits: { maxInstallments: org.payment_plan_max_installments, maxDays: org.payment_plan_max_days },
    };

    const r = await runStructured({ client, host, agent: collections, schema: CollectionSchema, input: collectionInput(input) });
    if (r.status === "capped") {
      out.capped = true;
      break;
    }
    if (r.status !== "done") continue;
    const plan = r.output.paymentPlan;
    const problem = plan ? planProblem(plan, input) : null;
    const validPlan = plan && !problem ? plan : null;
    const total = input.overdue.reduce((s, x) => s + x.outstandingCents, 0);
    await host.createDraft({
      agent: "collections",
      sessionId: null,
      kind: "collection_message",
      summary: `Recordatorio de cobro para ${c.name}`,
      relatedId: customerId,
      payload: {
        customer_id: customerId,
        customer: c.name,
        phone: c.phone,
        runs: input.overdue.map((x) => x.number),
        total_cents: total,
        body: validPlan ? `${r.output.message.trim()}\n\n${planText(validPlan)}` : r.output.message.trim(),
        payment_plan: validPlan as unknown as Json,
        ...(problem ? { plan_dropped: problem } : {}),
      },
    });
    out.drafted++;
  }
  return out;
}
