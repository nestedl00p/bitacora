import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { ActionForm } from "@/components/action-form";
import { PartFields } from "@/components/parts-fields";
import { Badge, Card, Disclosure, Field, PageTitle, SectionTitle } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { stockOf } from "@/lib/parts";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { addCrossRef, removeCrossRef, savePart } from "../actions";

export const metadata: Metadata = { title: "Repuesto" };

const RECENT = 30;
/** Suggested makers for a cross-reference; any other can be typed. */
const BRANDS = ["OEM", "Donaldson", "Fleetguard", "Baldwin", "WIX", "Mann"];

export default async function PartPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("parts");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const [{ data: p }, { data: usages }, { data: received }, { data: refs }, { data: lists }] = await Promise.all([
    supabase.from("parts").select("id, name, part_number, unit, min_stock, notes, active, part_stock(on_hand, on_order, avg_cost_cents)").eq("id", id).eq("org_id", m.orgId).maybeSingle(),
    supabase
      .from("part_usages")
      .select("id, quantity, unit_cost_cents, used_at, maintenance_event_id, machines(id, name)")
      .eq("part_id", id)
      .eq("org_id", m.orgId)
      .order("used_at", { ascending: false })
      .limit(RECENT),
    supabase
      .from("part_order_lines")
      .select("id, quantity, unit_cost_cents, part_orders!inner(id, supplier, status, ordered_at, received_at)")
      .eq("part_id", id)
      .eq("org_id", m.orgId)
      .order("id")
      .limit(RECENT),
    supabase.from("part_cross_refs").select("id, brand, number").eq("part_id", id).eq("org_id", m.orgId).order("brand"),
    supabase
      .from("schedule_parts")
      .select("id, quantity, maintenance_schedules(name, interval_hours, active, machine_categories(name), machines(id, name))")
      .eq("part_id", id)
      .eq("org_id", m.orgId),
  ]);
  if (!p) notFound();
  const s = stockOf(p.part_stock);
  const onHand = Number(s?.on_hand ?? 0);
  const low = Number(p.min_stock) > 0 && onHand < Number(p.min_stock);

  return (
    <>
      <PageTitle back={{ href: "/mantenimiento/repuestos", label: t("title") }} action={low ? <Badge tone="warn">{t("low")}</Badge> : undefined}>
        {p.name}
      </PageTitle>
      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">{t("onHand", { qty: onHand, unit: p.unit })}</p>
          {Number(s?.on_order ?? 0) > 0 && <p>{t("onOrder", { qty: Number(s?.on_order) })}</p>}
          {s?.avg_cost_cents != null && <p>{t("avgCost", { amount: money(s.avg_cost_cents), unit: p.unit })}</p>}
          <p className="text-muted">{t("minStockValue", { qty: Number(p.min_stock), unit: p.unit })}</p>
        </Card>

        <section>
          <SectionTitle>{t("crossRefs")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("crossRefsHint")}</p>
          {p.part_number && (
            <p className="text-sm">
              <span className="font-semibold">{t("partNumber")}:</span> {p.part_number}
            </p>
          )}
          {!refs?.length && <p className="text-sm text-muted">{t("noCrossRefs")}</p>}
          {!!refs?.length && (
            <ul className="divide-y divide-border text-sm">
              {refs.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                  <span>
                    <span className="font-semibold">{r.brand}</span> · {r.number}
                  </span>
                  <ActionButton action={removeCrossRef.bind(null, r.id)} label={tc("remove")} />
                </li>
              ))}
            </ul>
          )}
          <Disclosure summary={t("addCrossRef")} className="mt-2">
            <ActionForm action={addCrossRef.bind(null, p.id)} submitLabel={t("addCrossRef")} reset>
              <datalist id="brands">
                {BRANDS.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={t("brand")} name="brand" required maxLength={40} list="brands" hint={t("brandHint")} />
                <Field label={t("number")} name="number" required maxLength={80} />
              </div>
            </ActionForm>
          </Disclosure>
        </section>

        <section>
          <SectionTitle>{t("inLists")}</SectionTitle>
          {!lists?.length && <p className="text-sm text-muted">{t("notInLists")}</p>}
          <ul className="divide-y divide-border text-sm">
            {[...(lists ?? [])]
              .sort((a, b) => Number(a.maintenance_schedules?.interval_hours ?? 0) - Number(b.maintenance_schedules?.interval_hours ?? 0))
              .map((l) => {
                const s = l.maintenance_schedules;
                const line = t("listLine", { level: s?.name ?? "", scope: s?.machines?.name ?? s?.machine_categories?.name ?? "", qty: Number(l.quantity), unit: p.unit });
                return (
                  <li key={l.id} className={`py-1.5 ${s?.active === false ? "text-muted line-through" : ""}`}>
                    {s?.machines ? (
                      <Link href={`/flota/${s.machines.id}`} className="hover:text-accent">
                        {line}
                      </Link>
                    ) : (
                      line
                    )}
                  </li>
                );
              })}
          </ul>
        </section>

        <section>
          <SectionTitle>{t("usedOn")}</SectionTitle>
          {!usages?.length && <p className="text-sm text-muted">{t("neverUsed")}</p>}
          <ul className="divide-y divide-border text-sm">
            {usages?.map((u) => (
              <li key={u.id} className="flex justify-between gap-3 py-2">
                <span>
                  <Link href={u.maintenance_event_id ? `/mantenimiento/servicios/${u.maintenance_event_id}` : `/flota/${u.machines?.id}`} className="font-semibold hover:text-accent">
                    {u.machines?.name}
                  </Link>{" "}
                  · {formatDate(u.used_at, m.timezone)}
                </span>
                <span className="text-muted">
                  {Number(u.quantity)} {p.unit} · {money(Math.round(Number(u.quantity) * u.unit_cost_cents))}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <SectionTitle>{t("orders")}</SectionTitle>
          {!received?.length && <p className="text-sm text-muted">{t("noOrders")}</p>}
          <ul className="divide-y divide-border text-sm">
            {received?.map((l) => (
              <li key={l.id} className="flex justify-between gap-3 py-2">
                <Link href={`/mantenimiento/pedidos/${l.part_orders.id}`} className="hover:text-accent">
                  <span className="font-semibold">{l.part_orders.supplier ?? t("noSupplier")}</span> ·{" "}
                  {formatDate(l.part_orders.received_at ?? l.part_orders.ordered_at, m.timezone)} · {t(`status.${l.part_orders.status}`)}
                </Link>
                <span className="text-muted">
                  {Number(l.quantity)} × {money(l.unit_cost_cents)}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <SectionTitle>{tc("edit")}</SectionTitle>
          <Card>
            <ActionForm action={savePart.bind(null, p.id)} submitLabel={tc("save")}>
              <PartFields values={{ name: p.name, partNumber: p.part_number, unit: p.unit, minStock: Number(p.min_stock), notes: p.notes, active: p.active }} />
            </ActionForm>
          </Card>
        </section>
      </div>
    </>
  );
}
