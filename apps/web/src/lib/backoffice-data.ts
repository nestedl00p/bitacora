import "server-only";
import { NO_STATS, type OrgStats, type Stage, stageOf } from "./backoffice";
import type { createAdminClient } from "./supabase/admin";

type Db = ReturnType<typeof createAdminClient>;

export interface ClientRow {
  id: string;
  name: string;
  createdAt: string;
  suspendedAt: string | null;
  timezone: string;
  plan: { id: string; name: string; priceCents: number; maxMachines: number | null; maxUsers: number | null };
  stats: OrgStats;
  stage: Stage;
}

/** Every company with its plan, numbers and stage. Call only after requireAdmin(). */
export async function loadClients(db: Db): Promise<ClientRow[]> {
  const [orgs, stats] = await Promise.all([
    db.from("orgs").select("id, name, created_at, suspended_at, timezone, plans(id, name, price_cents, max_machines, max_users)").order("created_at", { ascending: false }),
    db.rpc("admin_org_stats"),
  ]);
  if (orgs.error) throw new Error(orgs.error.message);
  if (stats.error) throw new Error(stats.error.message);
  const byOrg = new Map(
    stats.data.map((s) => [
      s.org_id,
      {
        activeMachines: s.active_machines,
        members: s.members,
        ownersSignedIn: s.owners_signed_in,
        contracts: s.contracts,
        fieldReports: s.field_reports,
        lastActivityAt: s.last_activity_at,
      } satisfies OrgStats,
    ]),
  );
  return orgs.data.map((o) => {
    const s = byOrg.get(o.id) ?? NO_STATS;
    return {
      id: o.id,
      name: o.name,
      createdAt: o.created_at,
      suspendedAt: o.suspended_at,
      timezone: o.timezone,
      plan: {
        id: o.plans!.id,
        name: o.plans!.name,
        priceCents: o.plans!.price_cents,
        maxMachines: o.plans!.max_machines,
        maxUsers: o.plans!.max_users,
      },
      stats: s,
      stage: stageOf(s, o.suspended_at),
    };
  });
}
