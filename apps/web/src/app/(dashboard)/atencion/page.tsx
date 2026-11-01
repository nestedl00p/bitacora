import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AgentDrafts } from "@/components/agent-drafts";
import { DowntimeRow } from "@/components/downtime-row";
import { Badge, PageTitle, RowLink } from "@/components/ui";
import { money } from "@bitacora/billing";
import { runDates } from "@/lib/billing/period";
import { formatDate, formatDateTime, formatHours, formatLocalDate } from "@/lib/format";
import { fromLiters, fuelSymbol } from "@/lib/fuel";
import { loadMachineDue } from "@/lib/maintenance-data";
import { loadHolders, STALE_DAYS } from "@/lib/payments-data";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { stockOf } from "@/lib/parts";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { addDays, todayLocal, wallToIso } from "@/lib/time";

export const metadata: Metadata = { title: "Requiere atención" };

/** Expenses without a CCF and money sent from outside the company account are listed this many days. */
const PAYMENTS_DAYS = 90;

export default async function AttentionPage() {
  const m = await requireMembership();
  const t = await getTranslations("attention");
  const tr = await getTranslations("readings");
  const tm = await getTranslations("maintenance");
  const ta = await getTranslations("agents");
  const tp = await getTranslations("parts");
  const tf = await getTranslations("fuel");
  const tpay = await getTranslations("payments");
  const ti = await getTranslations("maintenance.inspection");
  const supabase = await createClient();
  const now = requestTime();
  const today = todayLocal(m.timezone, new Date(now));
  const [
    { data: events },
    { data: flagged },
    due,
    { data: runs },
    { data: balances },
    { data: drafts },
    { data: proposals },
    { data: members },
    { data: uncostedFuel },
    { data: uncostedServices },
    { data: lateOrders },
    { data: parts },
    { data: noCcf },
    { data: offBook },
    { data: fundBalances },
    holders,
    { data: findings },
  ] = await timedAll("atencion.data", [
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
    // Machine costs: fills and services without a cost leave the yearly report short.
    supabase
      .from("fuel_logs")
      .select("id, filled_at, liters, machines(name)")
      .eq("org_id", m.orgId)
      .is("cost_cents", null)
      .order("filled_at", { ascending: false }),
    supabase
      .from("maintenance_events")
      .select("id, kind, performed_at, machines(name), maintenance_schedules(name)")
      .eq("org_id", m.orgId)
      .is("cost_cents", null)
      .order("performed_at", { ascending: false }),
    supabase
      .from("part_orders")
      .select("id, supplier, reference, expected_on, machines(name)")
      .eq("org_id", m.orgId)
      .eq("status", "ordered")
      .lt("expected_on", today)
      .order("expected_on"),
    supabase.from("parts").select("id, name, unit, min_stock, part_stock(on_hand)").eq("org_id", m.orgId).eq("active", true).gt("min_stock", 0).order("name"),
    // Payments: expenses without a CCF and money not sent from the company account, recently.
    supabase
      .from("expenses")
      .select("id, paid_at, amount_cents, supplier")
      .eq("org_id", m.orgId)
      .is("ccf_number", null)
      .gte("paid_at", new Date(now - PAYMENTS_DAYS * 86_400_000).toISOString())
      .order("paid_at", { ascending: false }),
    supabase
      .from("fund_transfers")
      .select("id, sent_at, amount_cents, source, holder_user_id, holder_name")
      .eq("org_id", m.orgId)
      .neq("source", "company_account")
      .gte("sent_at", new Date(now - PAYMENTS_DAYS * 86_400_000).toISOString())
      .order("sent_at", { ascending: false }),
    supabase.from("fund_balances").select("holder_user_id, holder_name, balance_cents, last_received_at, last_spent_at").eq("org_id", m.orgId).gt("balance_cents", 0),
    loadHolders(supabase, m.orgId),
    // Inspection items that need attention or failed, until resolved or checked again.
    supabase
      .from("inspection_items")
      .select("id, item, rating, note, machines(name), maintenance_events!inspection_items_event_fk(id, kind, performed_at, maintenance_schedules(name))")
      .eq("org_id", m.orgId)
      .in("rating", ["attention", "failed"])
      .is("resolved_at", null)
      .order("created_at", { ascending: false }),
  ]);
  // Failures first, newest first within each.
  const openFindings = [...(findings ?? [])].sort((a, b) => Number(b.rating === "failed") - Number(a.rating === "failed"));
  const staleBalances = (fundBalances ?? []).filter(
    (b) => Math.max(Date.parse(b.last_received_at ?? "1970-01-01"), Date.parse(b.last_spent_at ?? "1970-01-01")) < now - STALE_DAYS * 86_400_000,
  );
  const lowParts = (parts ?? []).filter((p) => Number(stockOf(p.part_stock)?.on_hand ?? 0) < Number(p.min_stock));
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
    overdue.length + soon.length + (flagged?.length ?? 0) + missingStart.length + missingEnd.length + overduePayments.length + draftRuns.length + pendingDrafts.length +
      (uncostedFuel?.length ?? 0) + (uncostedServices?.length ?? 0) + (lateOrders?.length ?? 0) + lowParts.length +
      (noCcf?.length ?? 0) + (offBook?.length ?? 0) + staleBalances.length + openFindings.length === 0 &&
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
                    <p className="font-semibold">
                      {x.name} · {x.primary!.name}
                    </p>
                    <p className="text-sm text-muted">
                      {tm("overdueBy", { hours: formatHours(-x.primary!.remaining).replace(" h", "") })}
                      {x.primary!.includes.length > 0 && ` · ${tm("includes", { names: x.primary!.includes.join(", ") })}`}
                    </p>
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
                    <p className="font-semibold">
                      {x.name} · {x.primary!.name}
                    </p>
                    <p className="text-sm text-muted">
                      {tm("remaining", { hours: formatHours(x.primary!.remaining).replace(" h", "") })}
                      {x.primary!.includes.length > 0 && ` · ${tm("includes", { names: x.primary!.includes.join(", ") })}`}
                    </p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {openFindings.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("openFindings")} <Badge tone={openFindings.some((f) => f.rating === "failed") ? "bad" : "warn"}>{openFindings.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {openFindings.map((f) => {
                const e = f.maintenance_events;
                return (
                  <li key={f.id}>
                    <RowLink href={`/mantenimiento/servicios/${e?.id}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold">
                            {f.machines?.name} · {ti(`items.${f.item}`)}
                          </p>
                          {f.note && <p className="text-sm">{f.note}</p>}
                          {e && (
                            <p className="text-sm text-muted">
                              {ti("since", {
                                date: formatDate(e.performed_at, m.timezone),
                                service: e.kind === "repair" ? tm("kinds.repair") : (e.maintenance_schedules?.name ?? tm("kinds.service")),
                              })}
                            </p>
                          )}
                        </div>
                        <Badge tone={f.rating === "failed" ? "bad" : "warn"}>{ti(`ratingNames.${f.rating}`)}</Badge>
                      </div>
                    </RowLink>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {staleBalances.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("staleBalances")} <Badge tone="warn">{staleBalances.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {staleBalances.map((b) => (
                <li key={`${b.holder_user_id}-${b.holder_name}`}>
                  <RowLink href="/mantenimiento/pagos">
                    <p className="font-semibold">
                      {holders.label(b)} · {money(b.balance_cents ?? 0)}
                    </p>
                    <p className="text-sm text-muted">{tpay("stale", { days: STALE_DAYS })}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!noCcf?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("noCcf")} <Badge tone="warn">{noCcf.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {noCcf.map((e) => (
                <li key={e.id}>
                  <RowLink href={`/mantenimiento/pagos/gastos/${e.id}`}>
                    <p className="font-semibold">
                      {e.supplier ?? tpay("noSupplier")} · {money(e.amount_cents)}
                    </p>
                    <p className="text-sm text-muted">{formatDate(e.paid_at, m.timezone)}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!offBook?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("offBook")} <Badge tone="warn">{offBook.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {offBook.map((x) => (
                <li key={x.id}>
                  <RowLink href={`/mantenimiento/pagos/envios/${x.id}`}>
                    <p className="font-semibold">
                      {holders.label(x)} · {money(x.amount_cents)}
                    </p>
                    <p className="text-sm text-muted">
                      {formatDate(x.sent_at, m.timezone)} · {tpay(`sources.${x.source}`)}
                    </p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!lateOrders?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("lateOrders")} <Badge tone="bad">{lateOrders.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {lateOrders.map((o) => (
                <li key={o.id}>
                  <RowLink href={`/mantenimiento/pedidos/${o.id}`}>
                    <p className="font-semibold">
                      {o.supplier ?? tp("noSupplier")}
                      {o.reference && ` · ${o.reference}`}
                    </p>
                    <p className="text-sm text-muted">
                      {tp("expected", { date: formatLocalDate(o.expected_on!, m.timezone) })}
                      {o.machines && ` · ${o.machines.name}`}
                    </p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {lowParts.length > 0 && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("lowParts")} <Badge tone="warn">{lowParts.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {lowParts.map((p) => (
                <li key={p.id}>
                  <RowLink href={`/mantenimiento/repuestos/${p.id}`}>
                    <p className="font-semibold">{p.name}</p>
                    <p className="text-sm text-muted">
                      {tp("onHand", { qty: Number(stockOf(p.part_stock)?.on_hand ?? 0), unit: p.unit })} · {tp("minStockValue", { qty: Number(p.min_stock), unit: p.unit })}
                    </p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!uncostedFuel?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("uncostedFuel")} <Badge tone="warn">{uncostedFuel.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {uncostedFuel.map((f) => (
                <li key={f.id}>
                  <RowLink href={`/mantenimiento/combustible/${f.id}`}>
                    <p className="font-semibold">
                      {f.machines?.name} · {tf("amount_value", { amount: fromLiters(Number(f.liters), m.fuelUnit), unit: fuelSymbol(m.fuelUnit) })}
                    </p>
                    <p className="text-sm text-muted">{formatDateTime(f.filled_at, m.timezone)}</p>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
        {!!uncostedServices?.length && (
          <section>
            <h2 className="mb-2.5 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-muted">
              {t("uncostedServices")} <Badge tone="warn">{uncostedServices.length}</Badge>
            </h2>
            <ul className="space-y-2">
              {uncostedServices.map((e) => (
                <li key={e.id}>
                  <RowLink href={`/mantenimiento/servicios/${e.id}`}>
                    <p className="font-semibold">
                      {e.machines?.name} · {e.kind === "repair" ? tm("kinds.repair") : (e.maintenance_schedules?.name ?? tm("kinds.service"))}
                    </p>
                    <p className="text-sm text-muted">{formatDateTime(e.performed_at, m.timezone)}</p>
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
