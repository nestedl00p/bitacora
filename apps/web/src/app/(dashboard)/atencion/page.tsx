import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Requiere atención" };

export default async function AttentionPage() {
  const m = await requireMembership();
  const t = await getTranslations("attention");
  const supabase = await createClient();
  const { data: events } = await supabase
    .from("downtime_events")
    .select("id, started_at, ended_at, reason_code, customer_status, notes, machines(name)")
    .eq("org_id", m.orgId)
    .or("ended_at.is.null,customer_status.neq.confirmed")
    .order("started_at", { ascending: false });

  const groups = [
    { title: t("disputed"), tone: "bad" as const, items: events?.filter((e) => e.customer_status === "disputed") ?? [] },
    { title: t("openDowntime"), tone: "warn" as const, items: events?.filter((e) => e.ended_at === null) ?? [] },
    {
      title: t("pendingConfirmation"),
      tone: "neutral" as const,
      items: events?.filter((e) => e.ended_at !== null && e.customer_status === "pending") ?? [],
    },
  ].filter((g) => g.items.length > 0);

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      {groups.length === 0 && <p className="text-muted">{t("allClear")}</p>}
      <div className="space-y-5">
        {groups.map((g) => (
          <section key={g.title}>
            <h2 className="mb-2 flex items-center gap-2 text-sm font-medium text-muted">
              {g.title} <Badge tone={g.tone}>{g.items.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {g.items.map((e) => (
                <li key={e.id}>
                  <Card>
                    <p className="font-medium">{e.machines?.name}</p>
                    <p className="text-sm text-muted">
                      {formatDateTime(e.started_at, m.timezone)}
                      {e.ended_at ? ` – ${formatDateTime(e.ended_at, m.timezone)}` : ""} · {t.has(`reasons.${e.reason_code}`) ? t(`reasons.${e.reason_code}`) : e.reason_code}
                    </p>
                    {e.notes && <p className="text-sm">{e.notes}</p>}
                  </Card>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
