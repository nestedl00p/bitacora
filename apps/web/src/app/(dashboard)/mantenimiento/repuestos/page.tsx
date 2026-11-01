import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { supplierLeadTimes } from "@bitacora/maintenance";
import { ActionForm } from "@/components/action-form";
import { MaintenanceTabs } from "@/components/maintenance-tabs";
import { OrderFields, PartFields } from "@/components/parts-fields";
import { Badge, Button, Disclosure, Field, PageTitle, RowLink, SectionTitle } from "@/components/ui";
import { formatDate, formatLocalDate } from "@/lib/format";
import { stockOf } from "@/lib/parts";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { todayLocal } from "@/lib/time";
import { createOrder, savePart } from "./actions";

export const metadata: Metadata = { title: "Repuestos" };

const RECENT_ORDERS = 15;

/** Matches ignoring case and spaces, so "p551 808" finds P551808. */
const squash = (s: string) => s.toUpperCase().replace(/\s+/g, "");

export default async function PartsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const { q: rawQ } = await searchParams;
  const q = (rawQ ?? "").trim().slice(0, 80);
  const m = await requireMembership();
  const t = await getTranslations("parts");
  const tm = await getTranslations("maintenance");
  const supabase = await createClient();
  const today = todayLocal(m.timezone, new Date(requestTime()));
  const [{ data: parts }, { data: pending }, { data: recent }, { data: machines }, { data: received }] = await timedAll("repuestos.data", [
    supabase
      .from("parts")
      .select("id, name, part_number, unit, min_stock, active, part_stock(on_hand, on_order, avg_cost_cents), part_cross_refs(brand, number)")
      .eq("org_id", m.orgId)
      .order("active", { ascending: false })
      .order("name"),
    supabase
      .from("part_orders")
      .select("id, supplier, reference, ordered_at, expected_on, machines(name), part_order_lines(quantity, unit_cost_cents, parts(name))")
      .eq("org_id", m.orgId)
      .eq("status", "ordered")
      .order("ordered_at"),
    supabase
      .from("part_orders")
      .select("id, supplier, reference, status, ordered_at, received_at, machines(name), part_order_lines(quantity, unit_cost_cents)")
      .eq("org_id", m.orgId)
      .neq("status", "ordered")
      .order("ordered_at", { ascending: false })
      .limit(RECENT_ORDERS),
    supabase.from("machines").select("id, name").eq("org_id", m.orgId).neq("status", "retired").order("name"),
    supabase.from("part_orders").select("supplier, ordered_at, received_at").eq("org_id", m.orgId).eq("status", "received"),
  ]);
  const leadTimes = supplierLeadTimes((received ?? []).map((o) => ({ supplier: o.supplier, orderedAt: Date.parse(o.ordered_at), receivedAt: o.received_at ? Date.parse(o.received_at) : null })));
  const needle = squash(q);
  const shown = needle
    ? (parts ?? []).filter((p) => [p.name, p.part_number ?? "", ...p.part_cross_refs.map((r) => r.number)].some((s) => squash(s).includes(needle)))
    : (parts ?? []);
  const total = (lines: { quantity: number; unit_cost_cents: number }[]) => lines.reduce((s, l) => s + Math.round(Number(l.quantity) * l.unit_cost_cents), 0);

  return (
    <>
      <PageTitle>{tm("title")}</PageTitle>
      <MaintenanceTabs current="parts" owner={m.role === "owner"} />
      <div className="space-y-6">
        <section>
          <SectionTitle>
            {t("pendingOrders")} {!!pending?.length && <Badge tone="warn">{pending.length}</Badge>}
          </SectionTitle>
          <Disclosure summary={t("newOrder")} className="mb-2">
            <ActionForm action={createOrder} submitLabel={t("createOrder")}>
              <OrderFields machines={machines ?? []} />
            </ActionForm>
          </Disclosure>
          {!pending?.length && <p className="text-sm text-muted">{t("noPending")}</p>}
          <ul className="space-y-2">
            {pending?.map((o) => {
              const late = o.expected_on !== null && o.expected_on < today;
              return (
                <li key={o.id}>
                  <RowLink href={`/mantenimiento/pedidos/${o.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className="truncate text-base font-semibold">
                          {o.supplier ?? t("noSupplier")}
                          {o.reference && ` · ${o.reference}`}
                        </p>
                        <p className="truncate">{o.part_order_lines.map((l) => `${Number(l.quantity)} × ${l.parts?.name}`).join(", ") || t("noLines")}</p>
                        <p className="text-muted">
                          {t("orderedOn", { date: formatDate(o.ordered_at, m.timezone) })}
                          {o.expected_on && ` · ${t("expected", { date: formatLocalDate(o.expected_on, m.timezone) })}`}
                          {o.machines && ` · ${o.machines.name}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {late && <Badge tone="bad">{t("late")}</Badge>}
                        <span className="text-sm font-semibold">{money(total(o.part_order_lines))}</span>
                      </div>
                    </div>
                  </RowLink>
                </li>
              );
            })}
          </ul>
        </section>

        <section>
          <SectionTitle>{t("stock")}</SectionTitle>
          <Disclosure summary={t("new")} className="mb-2">
            <ActionForm action={savePart.bind(null, null)} submitLabel={t("add")} reset>
              <PartFields />
            </ActionForm>
          </Disclosure>
          {!!parts?.length && (
            <form className="mb-2 flex items-end gap-2" role="search">
              <div className="min-w-0 flex-1">
                <Field label={t("search")} name="q" type="search" defaultValue={q} placeholder={t("searchPlaceholder")} />
              </div>
              <Button type="submit" small variant="secondary">
                {t("search")}
              </Button>
            </form>
          )}
          {!parts?.length && <p className="text-sm text-muted">{t("empty")}</p>}
          {!!q && !shown.length && <p className="text-sm text-muted">{t("noMatches", { q })}</p>}
          {!!q && (
            <Link href="/mantenimiento/repuestos" className="mb-2 inline-block text-sm text-accent hover:underline">
              {t("clearSearch")}
            </Link>
          )}
          <ul className="space-y-2">
            {shown.map((p) => {
              const s = stockOf(p.part_stock);
              const onHand = Number(s?.on_hand ?? 0);
              const low = p.active && Number(p.min_stock) > 0 && onHand < Number(p.min_stock);
              return (
                <li key={p.id}>
                  <RowLink href={`/mantenimiento/repuestos/${p.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className={`truncate text-base font-semibold ${p.active ? "" : "text-muted"}`}>
                          {p.name}
                          {p.part_number && <span className="font-normal text-muted"> · {p.part_number}</span>}
                        </p>
                        {p.part_cross_refs.length > 0 && (
                          <p className="truncate text-muted">{p.part_cross_refs.map((r) => `${r.brand} ${r.number}`).join(" · ")}</p>
                        )}
                        <p>
                          {t("onHand", { qty: onHand, unit: p.unit })}
                          {Number(s?.on_order ?? 0) > 0 && ` · ${t("onOrder", { qty: Number(s?.on_order) })}`}
                        </p>
                        {s?.avg_cost_cents != null && <p className="text-muted">{t("avgCost", { amount: money(s.avg_cost_cents), unit: p.unit })}</p>}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {low && <Badge tone="warn">{t("low")}</Badge>}
                        {!p.active && <Badge>{t("inactive")}</Badge>}
                      </div>
                    </div>
                  </RowLink>
                </li>
              );
            })}
          </ul>
        </section>

        {leadTimes.length > 0 && (
          <section>
            <SectionTitle>{t("leadTimes")}</SectionTitle>
            <ul className="divide-y divide-border text-sm">
              {leadTimes.map((l) => (
                <li key={l.supplier} className="flex justify-between gap-3 py-2">
                  <span className="font-semibold">{l.supplier}</span>
                  <span className="text-muted">{t("leadTime", { days: l.avgDays, orders: l.orders })}</span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {!!recent?.length && (
          <section>
            <SectionTitle>{t("pastOrders")}</SectionTitle>
            <ul className="space-y-2">
              {recent.map((o) => (
                <li key={o.id}>
                  <RowLink href={`/mantenimiento/pedidos/${o.id}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <p className="truncate font-semibold">
                          {o.supplier ?? t("noSupplier")}
                          {o.reference && ` · ${o.reference}`}
                        </p>
                        <p className="text-muted">
                          {o.received_at ? t("receivedOn", { date: formatDate(o.received_at, m.timezone) }) : t("orderedOn", { date: formatDate(o.ordered_at, m.timezone) })}
                          {o.machines && ` · ${o.machines.name}`}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge tone={o.status === "received" ? "good" : "neutral"}>{t(`status.${o.status}`)}</Badge>
                        <span className="text-sm font-semibold">{money(total(o.part_order_lines))}</span>
                      </div>
                    </div>
                  </RowLink>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
