// Stored rows → billing engine input. Shared by the dashboard's draft bills, billing runs and
// scheduled jobs, so every caller bills from exactly the same data. Rows load in a fixed order,
// so the same data always gives the same input (a draft run compares results to spot changes).
import { type BillingInputRaw, localPeriod } from "@bitacora/billing";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import type { Tables } from "./index";

export type ContractRow = Pick<Tables<"contracts">, "id" | "policy_snapshot">;
export type ContractMachineRow = Pick<
  Tables<"contract_machines">,
  "machine_id" | "slot" | "on_rent_at" | "off_rent_at" | "rate_overrides" | "policy_snapshot"
> & { machines: { name: string } | null };
export type DowntimeRow = Pick<Tables<"downtime_events">, "id" | "machine_id" | "started_at" | "ended_at" | "reason_code" | "customer_status">;
export type ReadingRow = Pick<Tables<"usage_readings">, "machine_id" | "read_at" | "hour_meter" | "kind">;
export type ExtraRow = Pick<Tables<"extras">, "id" | "code" | "label" | "unit" | "quantity" | "unit_price_cents" | "machine_id" | "charged_at">;
export type AdjustmentRow = Pick<Tables<"adjustments">, "id" | "amount_cents" | "reason">;

export interface BillingSources {
  contract: ContractRow;
  machines: ContractMachineRow[];
  downtime: DowntimeRow[];
  readings: ReadingRow[];
  extras: ExtraRow[];
  /** A billing run's manual adjustments. */
  adjustments?: AdjustmentRow[];
  holidays: string[];
  timezone: string;
  /** Local dates, inclusive. */
  from: string;
  to: string;
}

const orUndefined = <T>(v: T | null): T | undefined => (v === null ? undefined : v);
type MachineInput = BillingInputRaw["machines"][number];

/** Pure mapping from rows to engine input. */
export function toBillingInput(s: BillingSources): BillingInputRaw {
  return {
    contractId: s.contract.id,
    policy: s.contract.policy_snapshot as BillingInputRaw["policy"],
    machines: s.machines.map((m) => ({
      machineId: m.machine_id,
      name: m.machines?.name,
      slot: orUndefined(m.slot),
      onRentAt: m.on_rent_at,
      offRentAt: m.off_rent_at,
      rateOverrides: (m.rate_overrides ?? undefined) as MachineInput["rateOverrides"],
      policy: (m.policy_snapshot ?? undefined) as MachineInput["policy"],
    })),
    downtime: s.downtime.map((e) => ({
      id: e.id,
      machineId: e.machine_id,
      startedAt: e.started_at,
      endedAt: e.ended_at,
      reasonCode: e.reason_code,
      customerStatus: e.customer_status,
    })),
    readings: s.readings.map((r) => ({
      machineId: r.machine_id,
      readAt: r.read_at,
      hourMeter: Number(r.hour_meter),
      kind: r.kind,
    })),
    extras: s.extras.map((x) => ({
      id: x.id,
      code: x.code,
      label: orUndefined(x.label),
      unit: orUndefined(x.unit),
      quantity: x.quantity === null ? undefined : Number(x.quantity),
      unitPriceCents: orUndefined(x.unit_price_cents),
      machineId: orUndefined(x.machine_id),
      at: orUndefined(x.charged_at),
    })),
    adjustments: (s.adjustments ?? []).map((a) => ({ id: a.id, amountCents: a.amount_cents, reason: a.reason })),
    period: localPeriod(s.from, s.to, s.timezone),
    timezone: s.timezone,
    holidays: s.holidays,
  };
}

/**
 * Loads everything the engine needs to bill one contract over local dates [from, to], acting
 * as whoever the client is signed in as (RLS applies). With `runId`, that billing run's
 * adjustments are included. Returns null when the contract is not visible or has no machines.
 */
export async function loadBillingInput(
  db: SupabaseClient<Database>,
  orgId: string,
  contractId: string,
  from: string,
  to: string,
  timezone: string,
  runId?: string,
): Promise<BillingInputRaw | null> {
  const [contract, machines, readings, extras, holidays, adjustments] = await Promise.all([
    db.from("contracts").select("id, policy_snapshot").eq("id", contractId).eq("org_id", orgId).maybeSingle(),
    db
      .from("contract_machines")
      .select("machine_id, slot, on_rent_at, off_rent_at, rate_overrides, policy_snapshot, machines(name)")
      .eq("contract_id", contractId)
      .order("on_rent_at")
      .order("id"),
    db.from("usage_readings").select("machine_id, read_at, hour_meter, kind").eq("contract_id", contractId).order("read_at").order("id"),
    db
      .from("extras")
      .select("id, code, label, unit, quantity, unit_price_cents, machine_id, charged_at")
      .eq("contract_id", contractId)
      .order("charged_at", { nullsFirst: true })
      .order("id"),
    db.from("holidays").select("date").eq("org_id", orgId).order("date"),
    runId
      ? db.from("adjustments").select("id, amount_cents, reason").eq("billing_run_id", runId).order("created_at").order("id")
      : Promise.resolve({ data: [] as AdjustmentRow[], error: null }),
  ]);
  for (const r of [contract, machines, readings, extras, holidays, adjustments]) if (r.error) throw r.error;
  if (!contract.data || !machines.data?.length) return null;

  // Events tied to this contract, plus events logged without a contract on its machines
  // (the engine only credits the part that falls inside each machine's time on rent).
  const ids = [...new Set(machines.data.map((m) => m.machine_id))];
  const downtime = await db
    .from("downtime_events")
    .select("id, machine_id, started_at, ended_at, reason_code, customer_status")
    .or(`contract_id.eq.${contractId},and(contract_id.is.null,machine_id.in.(${ids.join(",")}))`)
    .order("started_at")
    .order("id");
  if (downtime.error) throw downtime.error;

  return toBillingInput({
    contract: contract.data,
    machines: machines.data,
    downtime: downtime.data,
    readings: readings.data ?? [],
    extras: extras.data ?? [],
    adjustments: adjustments.data ?? [],
    holidays: (holidays.data ?? []).map((h) => h.date),
    timezone,
    from,
    to,
  });
}
