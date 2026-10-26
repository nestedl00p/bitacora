import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Nav } from "@/components/nav";
import { Brand } from "@/components/ui";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { signOut } from "../login/actions";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  const t = await getTranslations("auth");
  const tc = await getTranslations("agents.copilot");
  const supabase = await createClient();
  // Same filter as the attention page, so the tab badge matches what's listed there. Without
  // customers (maintenance-only) nothing awaits a confirmation, so only open downtime counts.
  const [{ count: downtime }, { count: flagged }, { count: proposals }, { data: agents }] = await timedAll("layout.badges", [
    supabase
      .from("downtime_events")
      .select("id", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .or(MAINTENANCE_ONLY ? "ended_at.is.null" : "ended_at.is.null,customer_status.neq.confirmed"),
    supabase
      .from("usage_readings")
      .select("id", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .overlaps("flags", ["decreased", "impossible_jump", "off_shift_use", "photo_mismatch"])
      .is("reviewed_at", null),
    supabase
      .from("agent_drafts")
      .select("id", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .eq("status", "pending")
      .in("kind", ["downtime", "reading", "handoff"]),
    supabase.from("orgs").select("agents_enabled, plans(agents)").eq("id", m.orgId).single(),
  ]);
  const copilot = !MAINTENANCE_ONLY && m.role === "owner" && !!agents?.agents_enabled.includes("owner_copilot") && !!agents.plans?.agents.includes("owner_copilot");
  const badges = { attention: (downtime ?? 0) + (flagged ?? 0) + (MAINTENANCE_ONLY ? 0 : (proposals ?? 0)) };

  return (
    <div className="min-h-dvh pb-24 md:pb-10">
      <header className="border-b-2 border-border bg-surface">
        <div className="h-1 bg-accent" aria-hidden />
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <Brand size="sm" />
            <span className="hidden h-6 w-px bg-border sm:block" aria-hidden />
            <div className="hidden min-w-0 sm:block">
              <p className="truncate font-semibold leading-tight">{m.orgName}</p>
              <p className="text-xs font-medium text-muted">{m.plan.name}</p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            {copilot && (
              <Link
                href="/copiloto"
                className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-3 text-sm font-semibold text-accent hover:bg-accent-soft"
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12ZM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16h.01" />
                </svg>
                {tc("title")}
              </Link>
            )}
            <form action={signOut}>
              <button className="min-h-10 rounded-lg px-3 text-sm font-semibold text-muted hover:bg-neutral-soft hover:text-foreground">{t("signOut")}</button>
            </form>
          </div>
        </div>
        <div className="mx-auto px-4 pb-3 sm:hidden">
          <p className="truncate text-sm font-semibold">
            {m.orgName} <span className="font-medium text-muted">· {m.plan.name}</span>
          </p>
        </div>
        <div className="mx-auto hidden max-w-3xl px-3 pb-3 md:block">
          <Nav badges={badges} maintenanceOnly={MAINTENANCE_ONLY} />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      <div className="md:hidden">
        <Nav badges={badges} maintenanceOnly={MAINTENANCE_ONLY} />
      </div>
    </div>
  );
}
