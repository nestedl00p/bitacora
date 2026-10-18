import { getTranslations } from "next-intl/server";
import { Nav } from "@/components/nav";
import { Brand } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { signOut } from "../login/actions";

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const m = await requireMembership();
  const t = await getTranslations("auth");
  const supabase = await createClient();
  // Same filter as the attention page, so the tab badge matches what's listed there.
  const [{ count: downtime }, { count: flagged }] = await Promise.all([
    supabase
      .from("downtime_events")
      .select("id", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .or("ended_at.is.null,customer_status.neq.confirmed"),
    supabase
      .from("usage_readings")
      .select("id", { count: "exact", head: true })
      .eq("org_id", m.orgId)
      .overlaps("flags", ["decreased", "impossible_jump", "off_shift_use", "photo_mismatch"])
      .is("reviewed_at", null),
  ]);
  const badges = { attention: (downtime ?? 0) + (flagged ?? 0) };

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
          <form action={signOut}>
            <button className="min-h-10 rounded-lg px-3 text-sm font-semibold text-muted hover:bg-neutral-soft hover:text-foreground">{t("signOut")}</button>
          </form>
        </div>
        <div className="mx-auto px-4 pb-3 sm:hidden">
          <p className="truncate text-sm font-semibold">
            {m.orgName} <span className="font-medium text-muted">· {m.plan.name}</span>
          </p>
        </div>
        <div className="mx-auto hidden max-w-3xl px-3 pb-3 md:block">
          <Nav badges={badges} />
        </div>
      </header>
      <main className="mx-auto max-w-3xl px-4 py-6">{children}</main>
      <div className="md:hidden">
        <Nav badges={badges} />
      </div>
    </div>
  );
}
