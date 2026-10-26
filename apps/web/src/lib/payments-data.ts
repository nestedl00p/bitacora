import "server-only";
import { money } from "@bitacora/billing";
import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { HolderOption, PaidForGroup } from "@/components/payment-forms";
import { formatDate } from "./format";

type Db = SupabaseClient<Database>;

/** A balance still open this long after its last movement shows in Atención. */
export const STALE_DAYS = 14;

/** Expenses can be linked to what happened in the last this many days (plus pending orders). */
const LINK_DAYS = 120;

/** Members, and the names already used for people outside the app. */
export async function loadHolders(db: Db, orgId: string): Promise<{ options: HolderOption[]; label: (h: { holder_user_id: string | null; holder_name: string | null }) => string }> {
  const [{ data: members }, { data: sent }, { data: spent }] = await Promise.all([
    db.from("org_members").select("user_id, display_name").eq("org_id", orgId).order("created_at"),
    db.from("fund_transfers").select("holder_name").eq("org_id", orgId).not("holder_name", "is", null),
    db.from("expenses").select("holder_name").eq("org_id", orgId).not("holder_name", "is", null),
  ]);
  const names = new Map((members ?? []).map((m) => [m.user_id, m.display_name ?? "—"]));
  const outside = [...new Set([...(sent ?? []), ...(spent ?? [])].map((r) => r.holder_name!))].sort((a, b) => a.localeCompare(b, "es"));
  return {
    options: [
      ...(members ?? []).map((m) => ({ value: `user:${m.user_id}`, label: m.display_name ?? "—" })),
      ...outside.map((n) => ({ value: `name:${n}`, label: n })),
    ],
    label: (h) => (h.holder_user_id ? (names.get(h.holder_user_id) ?? "—") : (h.holder_name ?? "—")),
  };
}

/** What an expense can pay for: recent services and repairs, parts orders and fuel fills, or a machine. */
export async function loadPaidFor(
  db: Db,
  orgId: string,
  tz: string,
  now: number,
  labels: { maintenance: string; orders: string; fuel: string; machines: string; repair: string; service: string; noSupplier: string },
): Promise<PaidForGroup[]> {
  const since = new Date(now - LINK_DAYS * 86_400_000).toISOString();
  const [{ data: events }, { data: orders }, { data: fuel }, { data: machines }] = await Promise.all([
    db
      .from("maintenance_events")
      .select("id, kind, performed_at, machines(name), maintenance_schedules(name)")
      .eq("org_id", orgId)
      .gte("performed_at", since)
      .order("performed_at", { ascending: false }),
    db
      .from("part_orders")
      .select("id, supplier, reference, status, ordered_at, machines(name), part_order_lines(quantity, unit_cost_cents)")
      .eq("org_id", orgId)
      .neq("status", "cancelled")
      .or(`status.eq.ordered,ordered_at.gte.${since}`)
      .order("ordered_at", { ascending: false }),
    db.from("fuel_logs").select("id, filled_at, liters, machines(name)").eq("org_id", orgId).gte("filled_at", since).order("filled_at", { ascending: false }),
    db.from("machines").select("id, name").eq("org_id", orgId).neq("status", "retired").order("name"),
  ]);
  const total = (lines: { quantity: number; unit_cost_cents: number }[]) => lines.reduce((s, l) => s + Math.round(Number(l.quantity) * l.unit_cost_cents), 0);
  return [
    {
      label: labels.maintenance,
      options: (events ?? []).map((e) => ({
        value: `repair:${e.id}`,
        label: `${e.machines?.name} · ${e.kind === "repair" ? labels.repair : (e.maintenance_schedules?.name ?? labels.service)} · ${formatDate(e.performed_at, tz)}`,
      })),
    },
    {
      label: labels.orders,
      options: (orders ?? []).map((o) => ({
        value: `order:${o.id}`,
        label: [o.supplier ?? labels.noSupplier, o.reference, o.machines?.name, formatDate(o.ordered_at, tz), money(total(o.part_order_lines))].filter(Boolean).join(" · "),
      })),
    },
    {
      label: labels.fuel,
      options: (fuel ?? []).map((f) => ({ value: `fuel:${f.id}`, label: `${f.machines?.name} · ${Number(f.liters)} L · ${formatDate(f.filled_at, tz)}` })),
    },
    { label: labels.machines, options: (machines ?? []).map((x) => ({ value: `machine:${x.id}`, label: x.name })) },
  ].filter((g) => g.options.length > 0);
}
