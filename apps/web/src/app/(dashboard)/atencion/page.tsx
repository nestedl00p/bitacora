import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AgentDrafts } from "@/components/agent-drafts";
import { DowntimeRow } from "@/components/downtime-row";
import { Badge, PageTitle, RowLink } from "@/components/ui";
import { money } from "@bitacora/billing";
import { runDates } from "@/lib/billing/period";
import { formatHours, formatLocalDate } from "@/lib/format";
import { loadMachineDue } from "@/lib/maintenance-data";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { addDays, todayLocal, wallToIso } from "@/lib/time";

export const metadata: Metadata = { title: "Requiere atención" };

export default async function AttentionPage() {
  const m = await requireMembership();
  const t = await getTranslations("attention");
  const tr = await getTranslations("readings");
  const tm = await getTranslations("maintenance");
  const ta = await getTranslations("agents");
  const supabase = await createClient();
  const now = requestTime();
  const today = todayLocal(m.timezone, new Date(now));
  const [{ data: events }, { data: flagged }, due, { data: runs }, { data: balances }, { data: drafts }, { data: proposals }, { data: members }] = await Promise.all([
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code, customer_status, source, notes, customer_note, machines(name), contracts(customers(name))")
      .eq("org_id", m.orgId)
      .or(MAINTENANCE_ONLY ? "ended_at.is.null" : "ended_at.is.null,customer_status.neq.confirmed")
      .order("started_at", { ascending: false }),
    supabase
      .from("usage_readings")
      .select("id, hour_meter, flags, read_at, machines(name)")
      .eq("org_id", m.orgId)
      .overlaps("flags", ["decreased", "impossible_jump", "off_shift_use", "photo_mismatch"])
      .is("reviewed_at", null)
      .order("read_at", { ascending: false }),
    loadMachineDue(supabase, m.orgId, m.timezone, now),
    // Issued runs past their due date; the ones still owed are listed (and the customer is reminded by WhatsApp).
    supabase
      .from("billing_runs")
      .select("id, due_on, contracts(customers(name))")
      .eq("org_id", m.orgId)
      .eq("status", "issued")
      .lt("due_on", today)
      .order("due_on"),
    supabase.from("billing_run_balances").select("billing_run_id, outstanding_cents").eq("org_id", m.orgId).gt("outstanding_cents", 0).lt("due_on", today),
    // Drafts whose period has ended or ends tomorrow: ready for the owner to review and issue.
    supabase
      .from("billing_runs")
      .select("id, period_start, period_end, total_cents, contracts(customers(name))")
      .eq("org_id", m.orgId)
      .eq("status", "draft")
      .lte("period_end", wallToIso(addDays(today, 2), "00:00", m.timezone))
      .order("period_end"),
    // Field reports and customer questions the agents left for the owner (Phase 8).
    supabase
      .from("agent_drafts")
      .select("id, kind, summary, payload, source, created_at, reported_by")
      .eq("org_id", m.orgId)
      .eq("status", "pending")
      .in("kind", ["downtime", "reading", "handoff"])
      .order("created_at", { ascending: false }),
    supabase.from("org_members").select("user_id, display_name").eq("org_id", m.orgId),
  ]);
  const names = new Map((members ?? []).map((x) => [x.user_id, x.display_name]));
  const pendingDrafts = (MAINTENANCE_ONLY ? [] : (proposals ?? [])).map((d) => ({ ...d, reporter: d.reported_by ? (names.get(d.reported_by) ?? null) : null }));
  const owed = new Map((balances ?? []).map((b) => [b.billing_run_id!, b.outstanding_cents ?? 0]));
  // Maintenance-only hides billing and the agents, and with no customers nothing awaits a confirmation: only open downtime is listed.
  const overduePayments = MAINTENANCE_ONLY ? [] : (runs ?? []).filter((r) => owed.has(r.id)).map((r) => ({ ...r, outstanding: owed.get(r.id)! }));
  const draftRuns = MAINTENANCE_ONLY ? [] : (drafts ?? []);

  const overdue = due.filter((x) => x.status !== "retired" && x.primary?.status === "overdue");
  const soon = due.filter((x) => x.status !== "retired" && x.primary?.status === "due_soon");
  const missingStart = due.filter((x) => x.missing === "missing_start");
  const missingEnd = due.filter((x) => x.missing === "missing_end");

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

  const extra =
    overdue.length + soon.length + (flagged?.length ?? 0) + missingStart.length + missingEnd.length + overduePayments.length + draftRuns.length + pendingDrafts.length === 0 &&
    groups.length === 0;

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      {extra && (
        <div className="flex items-center gap-3 rounded-2xl border-l-4 border-good bg-good-soft p-4 font-semibold text-good">
          <svg viewBox="0 0 24 24" className="size-6 shrink-0" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <path d="m5 12 5 5L20 7" />
          </svg>
          {t("allClear")}
        </div>
      )}
      <div className="space-y-6">
        {pendingDrafts.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {ta("proposals")} <Badge tone="warn">{pendingDrafts.length}</Badge>
            </h2>
            <AgentDrafts drafts={pendingDrafts} timezone={m.timezone} owner={m.role === "owner"} />
          </section>
        )}
        {overduePayments.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("overduePayments")} <Badge tone="bad">{overduePayments.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {overduePayments.map((r) => (
                <li key={r.id}>
                  <RowLink href={`/cobros/${r.id}`}>
                    <p className="font-semibold">{r.contracts?.customers?.name}</p>
                    <p className="text-sm text-muted">{t("overdueSince", { date: formatLocalDate(r.due_on!, m.timezone), amount: money(r.outstanding) })}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {draftRuns.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("draftRuns")} <Badge tone="warn">{draftRuns.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {draftRuns.map((r) => {
                const { from, to } = runDates(r.period_start, r.period_end, m.timezone);
                return (
                  <li key={r.id}>
                    <RowLink href={`/cobros/${r.id}`}>
                      <p className="font-semibold">{r.contracts?.customers?.name}</p>
                      <p className="text-sm text-muted">
                        {t("draftRunPeriod", { period: `${formatLocalDate(from, m.timezone)} – ${formatLocalDate(to, m.timezone)}`, amount: money(r.total_cents) })}
                      </p>
                    </RowLink>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {overdue.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("overdueService")} <Badge tone="bad">{overdue.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {overdue.map((x) => (
                <li key={x.id}>
                  <RowLink href={`/flota/${x.id}`}>
                    <p className="font-semibold">{x.name}</p>
                    <p className="text-sm text-muted">{tm("overdueBy", { hours: formatHours(-x.primary!.remaining).replace(" h", "") })}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {soon.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("dueSoonService")} <Badge tone="warn">{soon.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {soon.map((x) => (
                <li key={x.id}>
                  <RowLink href={`/flota/${x.id}`}>
                    <p className="font-semibold">{x.name}</p>
                    <p className="text-sm text-muted">{tm("remaining", { hours: formatHours(x.primary!.remaining).replace(" h", "") })}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!flagged?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("flaggedReadings")} <Badge tone="warn">{flagged.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {flagged.map((r) => (
                <li key={r.id}>
                  <RowLink href={`/lecturas/${r.id}`}>
                    <p className="font-semibold">{r.machines?.name} · {formatHours(Number(r.hour_meter))}</p>
                    <p className="text-sm text-muted">{r.flags.map((f) => (tr.has(`flag.${f}`) ? tr(`flag.${f}`) : f)).join(" · ")}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {missingStart.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("missingStart")} <Badge tone="warn">{missingStart.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {missingStart.map((x) => (
                <li key={x.id}>
                  <RowLink href={`/flota/${x.id}`}>
                    <p className="font-semibold">{x.name}</p>
                    {x.onRentCustomer && <p className="text-sm text-muted">{x.onRentCustomer}</p>}
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {missingEnd.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("missingEnd")} <Badge tone="warn">{missingEnd.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {missingEnd.map((x) => (
                <li key={x.id}>
                  <RowLink href={`/flota/${x.id}`}>
                    <p className="font-semibold">{x.name}</p>
                    {x.onRentCustomer && <p className="text-sm text-muted">{x.onRentCustomer}</p>}
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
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
