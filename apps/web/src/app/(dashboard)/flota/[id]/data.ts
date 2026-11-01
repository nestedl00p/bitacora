import "server-only";
import { cache } from "react";
import { meanBetweenRepairs, repairDowntime, repairDurability } from "@bitacora/maintenance";
import { loadDueInputs } from "@/lib/maintenance-data";
import type { Membership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

/*
  The machine page is split in tabs, picked with ?seccion=. Each tab loads only what it shows;
  lists show PAGE rows and grow with ?n= ("Ver más").
*/

export const SECTIONS = ["resumen", "mantenimiento", "paros", "combustible", "lecturas", "maquina"] as const;
export type Section = (typeof SECTIONS)[number];
export const PAGE = 10;
const MAX_ROWS = 200;
/** Rows of each list on the summary tab. */
export const LATEST = 3;

/** What every tab gets from the page. */
export interface TabProps {
  machine: { id: string; name: string; serial: string | null; status: "available" | "rented" | "down" | "retired"; category_id: string | null; qr_token: string };
  m: Membership;
  now: number;
  /** Rows to show in the tab's list. */
  limit: number;
  /** Open the tab's "Registrar" form. */
  adding: boolean;
}

export const sectionOf = (value?: string): Section => (SECTIONS.includes(value as Section) ? (value as Section) : "resumen");

export function limitOf(value?: string) {
  const n = Number(value);
  return Number.isInteger(n) && n > PAGE ? Math.min(n, MAX_ROWS) : PAGE;
}

/** Link to a tab of a machine. `nuevo` opens the tab's form. */
export function machineHref(id: string, section: Section, extra: { n?: number; nuevo?: boolean } = {}) {
  const query = new URLSearchParams();
  if (section !== "resumen") query.set("seccion", section);
  if (extra.n) query.set("n", String(extra.n));
  if (extra.nuevo) query.set("nuevo", "1");
  const qs = query.toString();
  return `/flota/${id}${qs ? `?${qs}` : ""}`;
}

/** Service-due inputs, shared by the header and the tab in the same request. */
export const dueInputsFor = cache(async (orgId: string, machineId: string, now: number) => loadDueInputs(await createClient(), orgId, now, machineId));

/** Inspection findings still open. */
export const openFindings = cache(async (orgId: string, machineId: string) => {
  const supabase = await createClient();
  const { data } = await supabase
    .from("inspection_items")
    .select("id, item, rating, note, maintenance_events!inspection_items_event_fk(id, performed_at)")
    .eq("machine_id", machineId)
    .eq("org_id", orgId)
    .in("rating", ["attention", "failed"])
    .is("resolved_at", null)
    .order("created_at", { ascending: false });
  return data ?? [];
});

/** The latest services and repairs, with how long each repair held and how long its stop lasted. */
export async function loadServices(orgId: string, machineId: string, limit: number, now: number) {
  const supabase = await createClient();
  const [{ data: services }, { data: repairs }, { data: orders }, dueInputs] = await Promise.all([
    supabase
      .from("maintenance_events")
      .select(
        "id, kind, schedule_id, performed_at, hour_meter, notes, cost_cents, condition, maintenance_schedules(name), part_usages(quantity, unit_cost_cents), downtime_events(started_at, ended_at, reason_code)",
      )
      .eq("machine_id", machineId)
      .eq("org_id", orgId)
      .order("performed_at", { ascending: false })
      .limit(limit + 1),
    // Every repair, for how long each one held.
    supabase.from("maintenance_events").select("id, performed_at, hour_meter").eq("machine_id", machineId).eq("org_id", orgId).eq("kind", "repair"),
    // For how long each repair's stop waited on parts.
    supabase.from("part_orders").select("ordered_at, received_at, status").eq("org_id", orgId).eq("machine_id", machineId),
    dueInputsFor(orgId, machineId, now),
  ]);
  const held = repairDurability(
    (repairs ?? []).map((r) => ({ id: r.id, machineId, performedAt: Date.parse(r.performed_at), hourMeter: Number(r.hour_meter) })),
    dueInputs.readings,
    now,
  );
  const orderSpans = (orders ?? []).map((o) => ({ orderedAt: Date.parse(o.ordered_at), receivedAt: o.received_at ? Date.parse(o.received_at) : null, status: o.status }));
  const rows = (services ?? []).map((s) => ({
    ...s,
    held: held.get(s.id) ?? null,
    stopped:
      s.kind === "repair" && s.downtime_events
        ? repairDowntime(
            { startedAt: Date.parse(s.downtime_events.started_at), endedAt: s.downtime_events.ended_at ? Date.parse(s.downtime_events.ended_at) : null, reasonCode: s.downtime_events.reason_code },
            orderSpans,
            now,
          )
        : null,
  }));
  return { rows: rows.slice(0, limit), more: rows.length > limit, between: meanBetweenRepairs([...held.values()]) };
}

export type ServiceRowData = Awaited<ReturnType<typeof loadServices>>["rows"][number];
