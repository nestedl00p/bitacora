import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { DowntimeRow } from "@/components/downtime-row";
import { Badge, PageTitle } from "@/components/ui";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Requiere atención" };

export default async function AttentionPage() {
  const m = await requireMembership();
  const t = await getTranslations("attention");
  const supabase = await createClient();
  const { data: events } = await supabase
    .from("downtime_events")
    .select("id, started_at, ended_at, reason_code, customer_status, source, notes, machines(name), contracts(customers(name))")
    .eq("org_id", m.orgId)
    .or("ended_at.is.null,customer_status.neq.confirmed")
    .order("started_at", { ascending: false });
  const now = requestTime();

  // Each event shows once, in the most urgent group it belongs to.
  const groups = [
    { title: t("disputed"), tone: "bad" as const, items: events?.filter((e) => e.customer_status === "disputed") ?? [] },
    {
      title: t("openDowntime"),
      tone: "warn" as const,
      items: events?.filter((e) => e.ended_at === null && e.customer_status !== "disputed") ?? [],
    },
    {
      title: t("pendingConfirmation"),
      tone: "neutral" as const,
      items: events?.filter((e) => e.ended_at !== null && e.customer_status === "pending") ?? [],
    },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      {groups.length === 0 && (
        <div className="flex items-center gap-3 rounded-2xl border-l-4 border-good bg-good-soft p-4 font-semibold text-good">
          <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12 5 5L20 7" />
          </svg>
          {t("allClear")}
        </div>
      )}
      <div className="space-y-6">
        {groups.map((g) => (
          <section key={g.title}>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {g.title} <Badge tone={g.tone}>{g.items.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {g.items.map((e) => (
                <li key={e.id}>
                  <DowntimeRow event={e} timezone={m.timezone} now={now} showMachine />
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
