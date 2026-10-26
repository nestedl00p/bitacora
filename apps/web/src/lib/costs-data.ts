import type { BillingResult } from "@bitacora/billing";
import type { Database } from "@bitacora/db";
import type { CostInputs } from "@bitacora/maintenance";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchAll } from "./maintenance-data";
import { MAINTENANCE_ONLY } from "./modules";
import { wallToIso } from "./time";

type Db = SupabaseClient<Database>;

/** Local 1 January of `year` to 1 January of the next, as instants. */
export function yearBounds(year: number, tz: string): { from: string; to: string } {
  return { from: wallToIso(`${year}-01-01`, "00:00", tz), to: wallToIso(`${year + 1}-01-01`, "00:00", tz) };
}

/**
 * Everything yearSummary needs for one year, for the whole org or one machine. Income needs the
 * owner (RLS returns none to staff). Billed income comes from issued runs' lines, dated by the
 * end of the billed period; in maintenance-only mode there is none.
 */
export async function loadCostInputs(db: Db, orgId: string, year: number, tz: string, machineId?: string): Promise<CostInputs> {
  const { from, to } = yearBounds(year, tz);
  const [machines, maintenance, parts, fuel, income, runs, expenses] = await Promise.all([
    fetchAll((a, b) => {
      let q = db.from("machines").select("id, name").eq("org_id", orgId);
      if (machineId) q = q.eq("id", machineId);
      return q.order("name").order("id").range(a, b);
    }),
    fetchAll((a, b) => {
      let q = db.from("maintenance_events").select("machine_id, kind, performed_at, cost_cents").eq("org_id", orgId).gte("performed_at", from).lt("performed_at", to);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(a, b);
    }),
    fetchAll((a, b) => {
      let q = db.from("part_usages").select("machine_id, used_at, quantity, unit_cost_cents").eq("org_id", orgId).gte("used_at", from).lt("used_at", to);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(a, b);
    }),
    fetchAll((a, b) => {
      let q = db.from("fuel_logs").select("machine_id, filled_at, liters, cost_cents").eq("org_id", orgId).gte("filled_at", from).lt("filled_at", to);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(a, b);
    }),
    fetchAll((a, b) => {
      let q = db.from("machine_income").select("machine_id, month, amount_cents").eq("org_id", orgId).gte("month", `${year}-01-01`).lte("month", `${year}-12-01`);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(a, b);
    }),
    MAINTENANCE_ONLY
      ? Promise.resolve([])
      : fetchAll((a, b) =>
          db
            .from("billing_runs")
            .select("period_end, result")
            .eq("org_id", orgId)
            .eq("status", "issued")
            .gt("period_end", from)
            .lte("period_end", to)
            .order("id")
            .range(a, b),
        ),
    fetchAll((a, b) => {
      let q = db
        .from("expenses")
        .select("machine_id, paid_at, amount_cents, maintenance_event_id, part_order_id, fuel_log_id")
        .eq("org_id", orgId)
        .gte("paid_at", from)
        .lt("paid_at", to);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(a, b);
    }),
  ]);

  return {
    machines,
    maintenance: maintenance.map((e) => ({
      machineId: e.machine_id,
      kind: e.kind,
      performedAt: Date.parse(e.performed_at),
      costCents: e.cost_cents,
    })),
    parts: parts.map((p) => ({ machineId: p.machine_id, usedAt: Date.parse(p.used_at), quantity: Number(p.quantity), unitCostCents: p.unit_cost_cents })),
    fuel: fuel.map((f) => ({ machineId: f.machine_id, filledAt: Date.parse(f.filled_at), liters: Number(f.liters), costCents: f.cost_cents })),
    income: income.map((i) => ({ machineId: i.machine_id, month: i.month, amountCents: i.amount_cents })),
    expenses: expenses.map((e) => ({
      machineId: e.machine_id,
      paidAt: Date.parse(e.paid_at),
      amountCents: e.amount_cents,
      linked: !!(e.maintenance_event_id || e.part_order_id || e.fuel_log_id),
    })),
    // A period ends at an exclusive instant: one ending at local midnight on 1 January is last year's.
    billed: runs.flatMap((r) =>
      ((r.result as unknown as BillingResult).lines ?? [])
        .filter((l) => !machineId || l.machineId === machineId)
        .map((l) => ({ machineId: l.machineId, at: Date.parse(r.period_end) - 1, amountCents: l.amountCents })),
    ),
  };
}
