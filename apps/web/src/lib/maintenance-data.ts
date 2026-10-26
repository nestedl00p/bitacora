import {
  AVG_LOOKBACK_DAYS,
  dueForMachine,
  missingShift,
  type MeterReading,
  type Schedule,
  type Service,
  type ServiceDue,
} from "@bitacora/maintenance";
import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import { timedAll } from "./timing";

/** The signed-in client (RLS) on pages, the service-role client in the reminders job. */
type Db = SupabaseClient<Database>;

const DAY_MS = 86_400_000;
// The API returns at most this many rows per request (supabase/config.toml max_rows).
const PAGE = 1000;

export interface MachineDue {
  id: string;
  name: string;
  status: "available" | "rented" | "down" | "retired";
  categoryId: string | null;
  serial: string | null;
  categoryName: string | null;
  hourMeter: number | null;
  lastReadAt: string | null;
  dues: ServiceDue[];
  primary: ServiceDue | null;
  missing: ReturnType<typeof missingShift>;
  onRentCustomer: string | null;
}

export interface DueInputs {
  schedules: Schedule[];
  services: Service[];
  readings: MeterReading[];
}

/** Every page of a query, so a busy org never gets a silently cut-off list. */
export async function fetchAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return rows;
  }
}

/**
 * What dueForMachine needs, for the whole org or one machine: schedules, every service, and
 * the readings from public.meter_points (first, latest, recent, and around meter replacements)
 * rather than the full history.
 */
export async function loadDueInputs(db: Db, orgId: string, now: number, machineId?: string): Promise<DueInputs> {
  const since = new Date(now - AVG_LOOKBACK_DAYS * DAY_MS).toISOString();
  const [schedules, services, readings] = await timedAll("due-inputs", [
    fetchAll((from, to) =>
      db
        .from("maintenance_schedules")
        .select("id, name, interval_hours, due_soon_hours, category_id, machine_id, active")
        .eq("org_id", orgId)
        .order("id")
        .range(from, to),
    ),
    fetchAll((from, to) => {
      let q = db.from("maintenance_events").select("id, machine_id, schedule_id, hour_meter, performed_at").eq("org_id", orgId);
      if (machineId) q = q.eq("machine_id", machineId);
      return q.order("id").range(from, to);
    }),
    fetchAll((from, to) =>
      db.rpc("meter_points", { p_org: orgId, p_since: since, ...(machineId ? { p_machine: machineId } : {}) }).range(from, to),
    ),
  ]);

  return {
    schedules: schedules.map((s) => ({
      id: s.id,
      name: s.name,
      intervalHours: Number(s.interval_hours),
      dueSoonHours: Number(s.due_soon_hours),
      categoryId: s.category_id,
      machineId: s.machine_id,
      active: s.active,
    })),
    services: services.map((s) => ({
      machineId: s.machine_id,
      scheduleId: s.schedule_id,
      hourMeter: Number(s.hour_meter),
      performedAt: Date.parse(s.performed_at),
    })),
    readings: readings.map((r) => ({
      machineId: r.machine_id,
      readAt: Date.parse(r.read_at),
      hourMeter: Number(r.hour_meter),
      kind: r.kind,
    })),
  };
}

/** Loads schedules, services and readings for an org and computes due status per machine. */
export async function loadMachineDue(db: Db, orgId: string, tz: string, now: number): Promise<MachineDue[]> {
  const [machines, inputs] = await timedAll("machine-due", [
    fetchAll((from, to) =>
      db
        .from("machines")
        .select("id, name, serial, status, category_id, machine_categories(name), contract_machines(on_rent_at, off_rent_at, contracts(status, customers(name)))")
        .eq("org_id", orgId)
        .order("name")
        .order("id")
        .range(from, to),
    ),
    loadDueInputs(db, orgId, now),
  ]);

  return machines.map((m) => {
    const mine = inputs.readings.filter((r) => r.machineId === m.id).sort((a, b) => a.readAt - b.readAt);
    const last = mine.at(-1);
    const onRent = m.contract_machines.find(
      (cm) => Date.parse(cm.on_rent_at) <= now && (cm.off_rent_at === null || Date.parse(cm.off_rent_at) > now) && cm.contracts?.status === "active",
    );
    const dues = dueForMachine({ id: m.id, categoryId: m.category_id }, inputs.schedules, inputs.services, mine, now);
    return {
      id: m.id,
      name: m.name,
      status: m.status,
      categoryId: m.category_id,
      serial: m.serial,
      categoryName: m.machine_categories?.name ?? null,
      hourMeter: last?.hourMeter ?? null,
      lastReadAt: last ? new Date(last.readAt).toISOString() : null,
      dues,
      primary: dues[0] ?? null,
      missing: missingShift({
        onRent: !!onRent,
        last: last ? { kind: last.kind ?? "manual", readAt: last.readAt } : null,
        now,
        tz,
      }),
      onRentCustomer: onRent?.contracts?.customers?.name ?? null,
    };
  });
}
