import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { Card, PageTitle } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Contratos" };

export default async function ContractsPage() {
  const m = await requireMembership();
  const t = await getTranslations("contracts");
  const supabase = await createClient();
  const { data: contracts } = await supabase
    .from("contracts")
    .select("id, start_at, end_at, policy_snapshot, customers(name), contract_machines(machines(name))")
    .eq("org_id", m.orgId)
    .eq("status", "active")
    .order("start_at", { ascending: false });

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <p className="mb-3 text-sm text-muted">{t("active", { count: contracts?.length ?? 0 })}</p>
      <ul className="space-y-2">
        {contracts?.map((c) => (
          <li key={c.id}>
            <Card>
              <p className="font-medium">{c.customers?.name}</p>
              <p className="text-sm text-muted">
                {formatDate(c.start_at, m.timezone)} – {c.end_at ? formatDate(c.end_at, m.timezone) : "…"} ·{" "}
                {(c.policy_snapshot as { name?: string }).name}
              </p>
              <p className="text-sm">{c.contract_machines.map((cm) => cm.machines?.name).join(", ")}</p>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
