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
  const [{ data: contracts }, { data: balances }, ...counts] = await Promise.all([
    supabase
      .from("contracts")
      .select("id, status, start_at, end_at, reference, policy_snapshot, customers(name), contract_machines(machines(name))")
      .eq("org_id", m.orgId)
      .eq("status", tab)
      .order("start_at", { ascending: false })
      .limit(200),
    // Only contracts that have issued bills or payments have a balance to show.
    supabase.from("contract_balances").select("contract_id, balance_cents").eq("org_id", m.orgId).neq("balance_cents", 0),
    ...TABS.map((s) => supabase.from("contracts").select("id", { count: "exact", head: true }).eq("org_id", m.orgId).eq("status", s)),
  ]);

  const balance = new Map((balances ?? []).map((b) => [b.contract_id!, b.balance_cents ?? 0]));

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
      <nav className="-mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" aria-label={t("title")}>
        {TABS.map((s, i) => (
          <Link
            key={s}
            href={s === "active" ? "/contratos" : `/contratos?estado=${s}`}
            aria-current={s === tab ? "page" : undefined}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 text-sm font-semibold ${
              s === tab ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground"
            }`}
          >
            {t(`tabs.${s}`)}
            <span className={`rounded-full px-1.5 text-xs tabular-nums ${s === tab ? "bg-background/20" : "bg-neutral-soft"}`}>{counts[i]?.count ?? 0}</span>
          </Link>
        ))}
      </nav>
      {!contracts?.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {contracts?.map((c) => (
          <li key={c.id}>
            <ContractRow contract={c} timezone={m.timezone} balanceCents={balance.get(c.id)} />
          </li>
        ))}
      </ul>
    </>
  );
}
