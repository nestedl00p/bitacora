import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { CollectionDrafts } from "@/components/collection-drafts";
import { RunRow } from "@/components/run-row";
import { Button, Card, Disclosure, Field, PageTitle, Select } from "@/components/ui";
import type { RunState } from "@/lib/billing/period";
import { loadRunSummaries } from "@/lib/billing/run-data";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { monthBounds, todayLocal } from "@/lib/time";
import { createDueRuns } from "./actions";
import { DueRunsForm } from "./forms";

export const metadata: Metadata = { title: "Cobros" };

const TABS = ["pending", "draft", "paid", "void"] as const;
type Tab = (typeof TABS)[number];
const IN_TAB: Record<Tab, RunState[]> = { pending: ["overdue", "pending"], draft: ["draft"], paid: ["paid"], void: ["void"] };

export default async function BillingPage({ searchParams }: { searchParams: Promise<{ estado?: string }> }) {
  const { estado } = await searchParams;
  const tab: Tab = TABS.includes(estado as Tab) ? (estado as Tab) : "pending";
  const m = await requireMembership();
  const t = await getTranslations("billing");
  const supabase = await createClient();
  const today = todayLocal(m.timezone, new Date(requestTime()));
  const runs = await loadRunSummaries(supabase, m.orgId, m.timezone, today);

  const owed = runs.filter((r) => r.state === "pending" || r.state === "overdue");
  const overdue = owed.filter((r) => r.state === "overdue");
  const sum = (list: typeof runs) => list.reduce((s, r) => s + r.outstandingCents, 0);
  // Owed runs: overdue first, then by due date. Everything else: newest period first.
  const listed = runs
    .filter((r) => IN_TAB[tab].includes(r.state))
    .sort((a, b) => (tab === "pending" ? (a.dueOn ?? "").localeCompare(b.dueOn ?? "") : 0));
  const month = monthBounds(today);
  // Collections (Phase 8): reminders drafted for customers with overdue bills.
  const [{ data: org }, { data: reminders }] = await Promise.all([
    supabase.from("orgs").select("agents_enabled, plans(agents)").eq("id", m.orgId).single(),
    supabase.from("agent_drafts").select("id, payload").eq("org_id", m.orgId).eq("kind", "collection_message").eq("status", "pending").order("created_at"),
  ]);
  const collections = m.role === "owner" && !!org?.agents_enabled.includes("collections") && !!org.plans?.agents.includes("collections");

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>

      <div className="mb-5 grid grid-cols-3 gap-2">
        <Card className="p-3">
          <p className="text-xs font-semibold text-muted">{t("summary.outstanding")}</p>
          <p className="text-lg font-bold tabular-nums">{money(sum(owed))}</p>
        </Card>
        <Card className="p-3">
          <p className="text-xs font-semibold text-muted">{t("summary.overdue")}</p>
          <p className={`text-lg font-bold tabular-nums ${overdue.length ? "text-bad" : ""}`}>{money(sum(overdue))}</p>
        </Card>
        <Card className="p-3">
          <p className="text-xs font-semibold text-muted">{t("summary.drafts")}</p>
          <p className="text-lg font-bold tabular-nums">{runs.filter((r) => r.state === "draft").length}</p>
        </Card>
      </div>

      {collections && (overdue.length > 0 || !!reminders?.length) && <CollectionDrafts drafts={reminders ?? []} />}

      {m.role === "owner" && (
        <div className="mb-5 space-y-2">
          <Disclosure summary={t("due.title")}>
            <DueRunsForm action={createDueRuns} today={today} />
          </Disclosure>
          <Disclosure summary={t("export.title")}>
            <form action="/cobros/exportar" method="get" className="space-y-3">
              <p className="text-sm text-muted">{t("export.hint")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("export.from")} name="desde" type="date" required defaultValue={month.from} />
                <Field label={t("export.to")} name="hasta" type="date" required defaultValue={month.to} />
              </div>
              <Select label={t("export.kind")} name="detalle" defaultValue="cobros">
                <option value="cobros">{t("export.runs")}</option>
                <option value="lineas">{t("export.lines")}</option>
              </Select>
              <Button type="submit" small variant="secondary">
                {t("export.submit")}
              </Button>
            </form>
          </Disclosure>
        </div>
      )}

      <nav className="-mx-4 mb-4 flex gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none]" aria-label={t("title")}>
        {TABS.map((s) => (
          <Link
            key={s}
            href={s === "pending" ? "/cobros" : `/cobros?estado=${s}`}
            aria-current={s === tab ? "page" : undefined}
            className={`inline-flex min-h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border-2 px-3.5 text-sm font-semibold ${
              s === tab ? "border-foreground bg-foreground text-background" : "border-border bg-surface text-muted hover:border-border-strong hover:text-foreground"
            }`}
          >
            {t(`tabs.${s}`)}
            <span className={`rounded-full px-1.5 text-xs tabular-nums ${s === tab ? "bg-background/20" : "bg-neutral-soft"}`}>
              {runs.filter((r) => IN_TAB[s].includes(r.state)).length}
            </span>
          </Link>
        ))}
      </nav>
      {listed.length === 0 && <p className="text-muted">{t(`empty.${tab}`)}</p>}
      <ul className="space-y-2">
        {listed.map((r) => (
          <li key={r.id}>
            <RunRow run={r} timezone={m.timezone} />
          </li>
        ))}
      </ul>
    </>
  );
}
