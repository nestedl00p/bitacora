import { formatUsd } from "@bitacora/agents";
import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Brand, Card, PageTitle } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = { title: "Costo de IA" };

// The platform's view of AI cost per org and month, for pricing and margins (build plan,
// Phase 8). Only the emails in ADMIN_EMAILS see it; it reads every org with the service role.

const isAdmin = (email: string | null) =>
  !!email &&
  (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());

/** First day of this month and the two before it, "YYYY-MM-01". */
function recentMonths(now = new Date()): string[] {
  return [0, 1, 2].map((back) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - back, 1));
    return d.toISOString().slice(0, 10);
  });
}

export default async function AdminAiPage({ searchParams }: { searchParams: Promise<{ mes?: string }> }) {
  const user = await requireUser();
  if (!isAdmin(user.email)) notFound();
  const t = await getTranslations("agents.admin");
  const months = recentMonths();
  const { mes } = await searchParams;
  const month = months.includes(mes ?? "") ? mes! : months[0]!;

  const db = createAdminClient();
  const [{ data: orgs }, { data: usage }] = await Promise.all([
    db.from("orgs").select("id, name, plans(name, price_cents, monthly_ai_tokens)").order("name"),
    db.from("agent_usage_monthly").select("org_id, agent, counted_tokens, cost_microusd").eq("month", month),
  ]);
  const rows = (orgs ?? []).map((o) => {
    const mine = (usage ?? []).filter((u) => u.org_id === o.id);
    return {
      ...o,
      tokens: mine.filter((u) => u.agent !== "photo_check").reduce((s, u) => s + (u.counted_tokens ?? 0), 0),
      cost: mine.reduce((s, u) => s + (u.cost_microusd ?? 0), 0),
    };
  });
  rows.sort((a, b) => b.cost - a.cost);
  const total = rows.reduce((s, r) => s + r.cost, 0);

  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
      <Brand size="sm" />
      <PageTitle>{t("title")}</PageTitle>
      <nav className="flex gap-1.5" aria-label={t("month")}>
        {months.map((mo) => (
          <Link
            key={mo}
            href={`/admin/ia?mes=${mo}`}
            aria-current={mo === month ? "page" : undefined}
            className={`inline-flex min-h-10 items-center rounded-full border-2 px-3.5 text-sm font-semibold ${
              mo === month ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:text-foreground"
            }`}
          >
            {mo.slice(0, 7)}
          </Link>
        ))}
      </nav>
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[32rem] text-sm">
          <thead className="text-left text-xs uppercase tracking-wider text-muted">
            <tr className="border-b border-border">
              <th className="px-4 py-3">{t("org")}</th>
              <th className="px-4 py-3">{t("plan")}</th>
              <th className="px-4 py-3 text-right">{t("tokens")}</th>
              <th className="px-4 py-3 text-right">{t("cost")}</th>
              <th className="px-4 py-3 text-right">{t("price")}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className="px-4 py-2.5 font-semibold">{r.name}</td>
                <td className="px-4 py-2.5">{r.plans?.name}</td>
                <td className="px-4 py-2.5 text-right tabular-nums">
                  {r.tokens.toLocaleString("en-US")} <span className="text-muted">({(r.plans?.monthly_ai_tokens ?? 0).toLocaleString("en-US")})</span>
                </td>
                <td className="px-4 py-2.5 text-right font-semibold tabular-nums">{formatUsd(r.cost)}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted">{money(r.plans?.price_cents ?? 0)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="border-t-2 border-border">
              <td className="px-4 py-3 font-bold" colSpan={3}>
                {t("total")}
              </td>
              <td className="px-4 py-3 text-right font-bold tabular-nums">{formatUsd(total)}</td>
              <td />
            </tr>
          </tfoot>
        </table>
      </Card>
    </main>
  );
}
