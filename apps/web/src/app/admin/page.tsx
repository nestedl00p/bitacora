import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { Badge, Card, LinkButton, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/admin";
import { monthlyRevenueCents, STAGE_TONE, STAGES, type Stage, usage } from "@/lib/backoffice";
import { loadClients } from "@/lib/backoffice-data";
import { formatDate } from "@/lib/format";
import { createAdminClient } from "@/lib/supabase/admin";

// The layout's title template only reaches the pages under it, not this one beside it.
export const metadata: Metadata = { title: { absolute: "Clientes · Backoffice" } };

const TZ = "America/El_Salvador";

export default async function AdminClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; etapa?: string }> }) {
  await requireAdmin();
  const t = await getTranslations("backoffice");
  const { q = "", etapa } = await searchParams;
  const stage = STAGES.includes(etapa as Stage) ? (etapa as Stage) : null;

  const clients = await loadClients(createAdminClient());
  const needle = q.trim().toLowerCase();
  const shown = clients.filter((c) => (!stage || c.stage === stage) && (!needle || c.name.toLowerCase().includes(needle)));
  const count = (s: Stage) => clients.filter((c) => c.stage === s).length;
  const href = (s: Stage | null) => {
    const params = new URLSearchParams();
    if (needle) params.set("q", q.trim());
    if (s) params.set("etapa", s);
    const qs = params.toString();
    return qs ? `/admin?${qs}` : "/admin";
  };

  const tiles = [
    { label: t("tiles.clients"), value: String(clients.length) },
    { label: t("tiles.onboarding"), value: String(count("invited") + count("setup")) },
    { label: t("tiles.active"), value: String(count("active")) },
    { label: t("tiles.revenue"), value: money(monthlyRevenueCents(clients.map((c) => ({ priceCents: c.plan.priceCents, suspendedAt: c.suspendedAt })))) },
  ];

  return (
    <>
      <PageTitle action={<LinkButton href="/admin/clientes/nuevo" variant="primary">{t("newClient")}</LinkButton>}>{t("title")}</PageTitle>

      <dl className="mb-5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {tiles.map((tile) => (
          <Card key={tile.label} className="p-3.5">
            <dt className="text-xs font-bold uppercase tracking-wider text-muted">{tile.label}</dt>
            <dd className="mt-1 text-2xl font-bold tabular-nums tracking-tight">{tile.value}</dd>
          </Card>
        ))}
      </dl>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <nav className="flex flex-wrap gap-1.5" aria-label={t("stage")}>
          {[null, ...STAGES].map((s) => {
            const active = s === stage;
            return (
              <Link
                key={s ?? "all"}
                href={href(s)}
                aria-current={active ? "page" : undefined}
                className={`inline-flex min-h-10 items-center gap-1.5 rounded-full border-2 px-3.5 text-sm font-semibold ${
                  active ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:text-foreground"
                }`}
              >
                {s ? t(`stages.${s}`) : t("allStages")}
                <span className="tabular-nums opacity-70">{s ? count(s) : clients.length}</span>
              </Link>
            );
          })}
        </nav>
        <form action="/admin" className="ml-auto flex min-w-48 flex-1 gap-2 sm:max-w-xs">
          {stage && <input type="hidden" name="etapa" value={stage} />}
          <input
            type="search"
            name="q"
            defaultValue={q}
            placeholder={t("search")}
            aria-label={t("search")}
            className="min-h-10 w-full rounded-xl border border-border-strong/70 bg-surface px-3.5 text-sm outline-none placeholder:text-muted/70 focus:border-accent focus:ring-4 focus:ring-accent/20"
          />
        </form>
      </div>

      {shown.length === 0 ? (
        <Card className="py-10 text-center text-muted">{clients.length === 0 ? t("empty") : t("noMatches")}</Card>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full min-w-[44rem] text-sm">
            <thead className="text-left text-xs uppercase tracking-wider text-muted">
              <tr className="border-b border-border">
                <th className="px-4 py-3">{t("cols.client")}</th>
                <th className="px-4 py-3">{t("cols.stage")}</th>
                <th className="px-4 py-3">{t("cols.plan")}</th>
                <th className="px-4 py-3 text-right">{t("cols.machines")}</th>
                <th className="px-4 py-3 text-right">{t("cols.users")}</th>
                <th className="px-4 py-3">{t("cols.lastActivity")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => {
                const machines = usage(c.stats.activeMachines, c.plan.maxMachines);
                const users = usage(c.stats.members, c.plan.maxUsers);
                return (
                  <tr key={c.id} className="border-b border-border last:border-0 hover:bg-surface-raised">
                    <td className="px-4 py-3">
                      <Link href={`/admin/clientes/${c.id}`} className="font-semibold underline-offset-2 hover:underline">
                        {c.name}
                      </Link>
                      <p className="text-xs text-muted">{t("since", { date: formatDate(c.createdAt, TZ) })}</p>
                    </td>
                    <td className="px-4 py-3">
                      <Badge tone={STAGE_TONE[c.stage]}>{t(`stages.${c.stage}`)}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      {c.plan.name}
                      <p className="text-xs text-muted tabular-nums">{money(c.plan.priceCents)}</p>
                    </td>
                    <td className={`px-4 py-3 text-right tabular-nums ${machines.over ? "font-bold text-bad" : ""}`}>{machines.text}</td>
                    <td className={`px-4 py-3 text-right tabular-nums ${users.over ? "font-bold text-bad" : ""}`}>{users.text}</td>
                    <td className="px-4 py-3 text-muted">{c.stats.lastActivityAt ? formatDate(c.stats.lastActivityAt, TZ) : t("never")}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
