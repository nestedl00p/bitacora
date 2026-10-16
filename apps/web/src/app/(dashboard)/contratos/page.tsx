import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ContractRow } from "@/components/contract-row";
import { LinkButton, PageTitle } from "@/components/ui";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Contratos" };

const TABS = ["active", "draft", "closed", "cancelled"] as const;
type Tab = (typeof TABS)[number];

export default async function ContractsPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const tab: Tab = TABS.includes(estado as Tab) ? (estado as Tab) : "active";
  const m = await requireMembership();
  const t = await getTranslations("contracts");
  const supabase = await createClient();
  const [{ data: contracts }, ...counts] = await Promise.all([
    supabase
      .from("contracts")
      .select("id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name))")
      .eq("org_id", m.orgId)
      .eq("status", tab)
      .order("start_at", { ascending: false })
      .limit(200),
    ...TABS.map((s) => supabase.from("contracts").select("id", { count: "exact", head: true }).eq("org_id", m.orgId).eq("status", s)),
  ]);

  return (
    <>
      <PageTitle
        action={
          <>
            <LinkButton href="/clientes">{t("customers")}</LinkButton>
            {m.role === "owner" && <LinkButton href="/contratos/importar">{t("import")}</LinkButton>}
            <LinkButton href="/contratos/nuevo" variant="primary">
              {t("new")}
            </LinkButton>
          </>
        }
      >
        {t("title")}
      </PageTitle>
      <nav className="mb-4 flex gap-1 overflow-x-auto" aria-label={t("title")}>
        {TABS.map((s, i) => (
          <Link
            key={s}
            href={s === "active" ? "/contratos" : `/contratos?estado=${s}`}
            aria-current={s === tab ? "page" : undefined}
            className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-sm ${s === tab ? "bg-accent/10 font-medium text-accent" : "text-muted"}`}
          >
            {t(`tabs.${s}`)} <span className="tabular-nums">({counts[i]?.count ?? 0})</span>
          </Link>
        ))}
      </nav>
      {!contracts?.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {contracts?.map((c) => (
          <li key={c.id}>
            <ContractRow contract={c} timezone={m.timezone} />
          </li>
        ))}
      </ul>
    </>
  );
}
