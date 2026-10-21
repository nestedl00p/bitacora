import "server-only";
import type {
  CopilotData,
  CustomerAssistantData,
  CustomerBill,
  FieldPhoto,
  FieldReporterData,
  FleetMachine,
} from "@bitacora/agents";
import type { BillingResult } from "@bitacora/billing";
import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll, loadMachineDue } from "../maintenance-data";
import { todayLocal } from "../time";

// Data ports: what each agent's tools may read. Every query is filtered to one org here, and the
// customer assistant's to one customer, so a tool can't reach further whatever the model asks.
// WhatsApp agents run with the service role (no user is signed in); the copilot runs as the
// signed-in owner, so RLS applies on top.

type Db = SupabaseClient<Database>;

const check = <T>(r: { data: T | null; error: { message: string } | null }): T => {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
};

/** Loads once per run: a tool may ask for the fleet several times. */
const once = <T>(load: () => Promise<T>) => {
  let p: Promise<T> | null = null;
  return () => (p ??= load());
};

// ── Field reporter ────────────────────────────────────────────────────────────
export function fieldReporterData(db: Db, orgId: string, timezone: string, photo: FieldPhoto | null): FieldReporterData {
  return {
    photo,
    machines: once(async (): Promise<FleetMachine[]> => {
      const now = Date.now();
      const [due, open, last, drafts] = await Promise.all([
        loadMachineDue(db, orgId, timezone, now),
        db.from("downtime_events").select("machine_id, started_at, reason_code").eq("org_id", orgId).is("ended_at", null),
        db.from("latest_readings").select("machine_id, hour_meter, read_at, kind").eq("org_id", orgId),
        db.from("agent_drafts").select("kind, payload, summary, related_id").eq("org_id", orgId).eq("status", "pending").in("kind", ["downtime", "reading"]),
      ]);
      const openBy = new Map(check(open).map((e) => [e.machine_id, e]));
      const lastBy = new Map(check(last).map((r) => [r.machine_id!, r]));
      const pending = check(drafts);
      return due.map((m) => {
        const o = openBy.get(m.id);
        const l = lastBy.get(m.id);
        return {
          id: m.id,
          name: m.name,
          serial: m.serial,
          category: m.categoryName,
          status: m.status,
          customer: m.onRentCustomer,
          openDowntime: o ? { startedAt: o.started_at, reasonCode: o.reason_code } : null,
          lastReading: l ? { hourMeter: Number(l.hour_meter), readAt: l.read_at!, kind: l.kind! } : null,
          pending: pending
            .filter((d) => d.related_id === m.id)
            .map((d) => {
              const p = d.payload as { action?: "down" | "up"; started_at?: string };
              return { kind: d.kind as "downtime" | "reading", action: p.action, startedAt: p.started_at, summary: d.summary };
            }),
        };
      });
    }),
  };
}

// ── Customer assistant ────────────────────────────────────────────────────────
export function customerAssistantData(db: Db, orgId: string, customerId: string): CustomerAssistantData {
  const contracts = once(async () => {
    const rows = check(
      await db
        .from("contracts")
        .select("id, reference, status, start_at, end_at, contract_machines(on_rent_at, off_rent_at, machines(name))")
        .eq("org_id", orgId)
        .eq("customer_id", customerId)
        .in("status", ["active", "closed"])
        .order("start_at", { ascending: false })
        .limit(20),
    );
    const balances = rows.length
      ? check(await db.from("contract_balances").select("contract_id, billed_cents, paid_cents, balance_cents").eq("org_id", orgId).in("contract_id", rows.map((c) => c.id)))
      : [];
    const by = new Map(balances.map((b) => [b.contract_id!, b]));
    return rows.map((c) => ({
      id: c.id,
      reference: c.reference,
      status: c.status as "active" | "closed",
      startAt: c.start_at,
      endAt: c.end_at,
      machines: c.contract_machines.map((cm) => ({ name: cm.machines?.name ?? "", onRentAt: cm.on_rent_at, offRentAt: cm.off_rent_at })),
      billedCents: by.get(c.id)?.billed_cents ?? 0,
      paidCents: by.get(c.id)?.paid_cents ?? 0,
      balanceCents: by.get(c.id)?.balance_cents ?? 0,
    }));
  });

  return {
    contracts,
    async bills(): Promise<CustomerBill[]> {
      const ids = (await contracts()).map((c) => c.id);
      if (!ids.length) return [];
      const runs = check(
        await db
          .from("billing_runs")
          .select("id, number, contract_id, period_start, period_end, total_cents, due_on, status, result")
          .eq("org_id", orgId)
          .in("contract_id", ids)
          .in("status", ["issued", "void"])
          .order("period_start", { ascending: false })
          .limit(24),
      );
      const owed = runs.length
        ? check(await db.from("billing_run_balances").select("billing_run_id, outstanding_cents").in("billing_run_id", runs.map((r) => r.id)))
        : [];
      const by = new Map(owed.map((b) => [b.billing_run_id!, b.outstanding_cents ?? 0]));
      return runs.map((r) => ({
        number: r.number!,
        contractId: r.contract_id,
        periodStart: r.period_start,
        periodEnd: r.period_end,
        totalCents: r.total_cents,
        outstandingCents: by.get(r.id) ?? 0,
        dueOn: r.due_on!,
        status: r.status as "issued" | "void",
        lines: (r.result as unknown as BillingResult).lines.map((l) => ({ explanation: l.explanation_es, amountCents: l.amountCents })),
      }));
    },
    async downtime() {
      const ids = (await contracts()).map((c) => c.id);
      if (!ids.length) return [];
      const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
      const rows = check(
        await db
          .from("downtime_events")
          .select("started_at, ended_at, reason_code, customer_status, machines(name)")
          .eq("org_id", orgId)
          .in("contract_id", ids)
          .or(`ended_at.is.null,ended_at.gte.${since}`)
          .order("started_at", { ascending: false })
          .limit(30),
      );
      return rows.map((e) => ({
        machine: e.machines?.name ?? "",
        startedAt: e.started_at,
        endedAt: e.ended_at,
        reasonCode: e.reason_code,
        customerStatus: e.customer_status,
      }));
    },
  };
}

// ── Owner copilot ─────────────────────────────────────────────────────────────
export function copilotData(db: Db, orgId: string, timezone: string): CopilotData {
  return {
    machines: once(async () => {
      const [due, open] = await Promise.all([
        loadMachineDue(db, orgId, timezone, Date.now()),
        db.from("downtime_events").select("machine_id, started_at, reason_code").eq("org_id", orgId).is("ended_at", null),
      ]);
      const openBy = new Map(check(open).map((e) => [e.machine_id, e]));
      return due.map((m) => {
        const o = openBy.get(m.id);
        return {
          id: m.id,
          name: m.name,
          category: m.categoryName,
          status: m.status,
          customer: m.onRentCustomer,
          hourMeter: m.hourMeter,
          nextService: m.primary
            ? {
                schedule: m.primary.name,
                remainingHours: Math.round(m.primary.remaining * 10) / 10,
                status: m.primary.status === "overdue" ? ("overdue" as const) : m.primary.status === "due_soon" ? ("soon" as const) : ("ok" as const),
              }
            : null,
          openDowntime: o ? { startedAt: o.started_at, reasonCode: o.reason_code } : null,
        };
      });
    }),
    async downtime(from, to) {
      const rows = await fetchAll((a, b) =>
        db
          .from("downtime_events")
          .select("machine_id, started_at, ended_at, reason_code, customer_status, machines(name), contracts(customers(name))")
          .eq("org_id", orgId)
          .lt("started_at", to)
          .or(`ended_at.is.null,ended_at.gt.${from}`)
          .order("started_at")
          .range(a, b),
      );
      return rows.map((e) => ({
        machineId: e.machine_id,
        machine: e.machines?.name ?? "",
        customer: e.contracts?.customers?.name ?? null,
        startedAt: e.started_at,
        endedAt: e.ended_at,
        reasonCode: e.reason_code,
        customerStatus: e.customer_status,
      }));
    },
    async machineLog(machineId, from) {
      const [readings, services] = await Promise.all([
        fetchAll((a, b) =>
          db.from("usage_readings").select("read_at, hour_meter, kind").eq("org_id", orgId).eq("machine_id", machineId).gte("read_at", from).order("read_at").range(a, b),
        ),
        db
          .from("maintenance_events")
          .select("performed_at, hour_meter, notes, maintenance_schedules(name)")
          .eq("org_id", orgId)
          .eq("machine_id", machineId)
          .gte("performed_at", from)
          .order("performed_at"),
      ]);
      return {
        readings: readings.map((r) => ({ readAt: r.read_at, hourMeter: Number(r.hour_meter), kind: r.kind })),
        services: check(services).map((s) => ({ performedAt: s.performed_at, hourMeter: Number(s.hour_meter), schedule: s.maintenance_schedules?.name ?? "", notes: s.notes })),
      };
    },
    async contracts(status) {
      let q = db
        .from("contracts")
        .select("id, reference, status, start_at, end_at, customers(name), contract_machines(machines(name))")
        .eq("org_id", orgId)
        .in("status", status === "active" ? ["active"] : ["active", "closed"])
        .order("start_at", { ascending: false });
      if (status === "all") q = q.limit(200);
      const rows = check(await q);
      if (!rows.length) return [];
      const ids = rows.map((c) => c.id);
      const today = todayLocal(timezone);
      const [balances, overdue] = await Promise.all([
        db.from("contract_balances").select("contract_id, billed_cents, paid_cents, balance_cents").in("contract_id", ids),
        db.from("billing_run_balances").select("contract_id, outstanding_cents").in("contract_id", ids).lt("due_on", today).gt("outstanding_cents", 0),
      ]);
      const bal = new Map(check(balances).map((b) => [b.contract_id!, b]));
      const late = new Map<string, number>();
      for (const r of check(overdue)) late.set(r.contract_id!, (late.get(r.contract_id!) ?? 0) + (r.outstanding_cents ?? 0));
      return rows.map((c) => ({
        id: c.id,
        customer: c.customers?.name ?? "",
        reference: c.reference,
        status: c.status,
        startAt: c.start_at,
        endAt: c.end_at,
        machines: [...new Set(c.contract_machines.map((cm) => cm.machines?.name ?? ""))],
        billedCents: bal.get(c.id)?.billed_cents ?? 0,
        paidCents: bal.get(c.id)?.paid_cents ?? 0,
        balanceCents: bal.get(c.id)?.balance_cents ?? 0,
        overdueCents: late.get(c.id) ?? 0,
      }));
    },
    async payments(from, to) {
      const rows = await fetchAll((a, b) =>
        db
          .from("payments")
          .select("amount_cents, paid_at, method, contracts(customers(name))")
          .eq("org_id", orgId)
          .gte("paid_at", from)
          .lt("paid_at", to)
          .order("paid_at")
          .range(a, b),
      );
      return rows.map((p) => ({ customer: p.contracts?.customers?.name ?? "", amountCents: p.amount_cents, paidAt: p.paid_at, method: p.method }));
    },
  };
}
