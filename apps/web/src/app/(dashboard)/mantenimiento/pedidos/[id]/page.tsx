import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { ActionForm } from "@/components/action-form";
import { LinkedPayments } from "@/components/linked-payments";
import { OrderFields } from "@/components/parts-fields";
import { Badge, Card, Field, PageTitle, SectionTitle, Select } from "@/components/ui";
import { formatDate, formatLocalDate } from "@/lib/format";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/time";
import { addOrderLine, cancelOrder, deleteOrder, receiveOrder, removeOrderLine, updateOrder } from "../../repuestos/actions";

export const metadata: Metadata = { title: "Pedido de repuestos" };

const TONE = { ordered: "warn", received: "good", cancelled: "neutral" } as const;

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("parts");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const today = todayLocal(m.timezone, new Date(requestTime()));
  const [{ data: o }, { data: parts }, { data: machines }] = await Promise.all([
    supabase
      .from("part_orders")
      .select("id, supplier, reference, machine_id, status, ordered_at, expected_on, received_at, notes, machines(id, name), part_order_lines(id, quantity, unit_cost_cents, parts(id, name, unit))")
      .eq("id", id)
      .eq("org_id", m.orgId)
      .maybeSingle(),
    supabase.from("parts").select("id, name, unit").eq("org_id", m.orgId).eq("active", true).order("name"),
    supabase.from("machines").select("id, name").eq("org_id", m.orgId).neq("status", "retired").order("name"),
  ]);
  if (!o) notFound();
  const pending = o.status === "ordered";
  const total = o.part_order_lines.reduce((s, l) => s + Math.round(Number(l.quantity) * l.unit_cost_cents), 0);

  return (
    <>
      <PageTitle back={{ href: "/mantenimiento/repuestos", label: t("title") }} action={<Badge tone={TONE[o.status]}>{t(`status.${o.status}`)}</Badge>}>
        {o.supplier ?? t("noSupplier")}
        {o.reference && ` · ${o.reference}`}
      </PageTitle>
      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p>{t("orderedOn", { date: formatDate(o.ordered_at, m.timezone) })}</p>
          {o.expected_on && pending && (
            <p className={o.expected_on < today ? "font-semibold text-bad" : ""}>{t("expected", { date: formatLocalDate(o.expected_on, m.timezone) })}</p>
          )}
          {o.received_at && <p className="font-semibold text-good">{t("receivedOn", { date: formatDate(o.received_at, m.timezone) })}</p>}
          {o.machines && (
            <p>
              {t("forMachine")}:{" "}
              <Link href={`/flota/${o.machines.id}`} className="text-accent hover:underline">
                {o.machines.name}
              </Link>
            </p>
          )}
          {o.notes && <p className="pt-1">{o.notes}</p>}
        </Card>

        <section>
          <SectionTitle>{t("lines")}</SectionTitle>
          {!o.part_order_lines.length && <p className="text-sm text-muted">{t("noLines")}</p>}
          <ul className="divide-y divide-border text-sm">
            {o.part_order_lines.map((l) => (
              <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <Link href={`/mantenimiento/repuestos/${l.parts?.id}`} className="font-semibold hover:text-accent">
                    {l.parts?.name}
                  </Link>{" "}
                  · {Number(l.quantity)} {l.parts?.unit} × {money(l.unit_cost_cents)}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-semibold">{money(Math.round(Number(l.quantity) * l.unit_cost_cents))}</span>
                  {pending && <ActionButton action={removeOrderLine.bind(null, l.id)} label={tc("remove")} />}
                </span>
              </li>
            ))}
          </ul>
          {o.part_order_lines.length > 0 && <p className="mt-2 text-right font-bold">{t("total", { amount: money(total) })}</p>}
          {pending && (
            <Card className="mt-3">
              {parts?.length ? (
                <ActionForm action={addOrderLine.bind(null, o.id)} submitLabel={t("addLine")} reset variant="secondary">
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Select label={t("part")} name="partId" required defaultValue="">
                      <option value="" disabled>
                        {t("choosePart")}
                      </option>
                      {parts.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.unit})
                        </option>
                      ))}
                    </Select>
                    <Field label={t("quantity")} name="quantity" inputMode="decimal" required defaultValue="1" />
                    <Field label={t("unitCost")} name="unitCost" inputMode="decimal" required />
                  </div>
                </ActionForm>
              ) : (
                <p className="text-sm text-muted">
                  {t("noParts")}{" "}
                  <Link href="/mantenimiento/repuestos" className="font-semibold text-accent hover:underline">
                    {t("new")}
                  </Link>
                </p>
              )}
            </Card>
          )}
        </section>

        <LinkedPayments kind="order" id={o.id} orgId={m.orgId} timezone={m.timezone} />

        {pending && o.part_order_lines.length > 0 && (
          <Card className="space-y-2">
            <SectionTitle>{t("receive")}</SectionTitle>
            <p className="text-sm text-muted">{t("receiveHint")}</p>
            <ActionButton action={receiveOrder.bind(null, o.id)} label={t("receive")} variant="primary">
              <Field label={t("receivedOnLabel")} name="receivedOn" type="date" required max={today} defaultValue={today} />
            </ActionButton>
          </Card>
        )}

        {pending && (
          <section>
            <SectionTitle>{tc("edit")}</SectionTitle>
            <Card>
              <ActionForm action={updateOrder.bind(null, o.id)} submitLabel={tc("save")}>
                <OrderFields
                  machines={machines ?? []}
                  values={{ supplier: o.supplier, reference: o.reference, machineId: o.machine_id, expectedOn: o.expected_on, notes: o.notes }}
                />
              </ActionForm>
            </Card>
          </section>
        )}

        <div className="flex flex-wrap gap-2">
          {pending && <ActionButton action={cancelOrder.bind(null, o.id)} label={t("cancel")} confirm={t("cancelConfirm")} />}
          {m.role === "owner" && o.status !== "received" && (
            <ActionButton action={deleteOrder.bind(null, o.id)} label={t("delete")} variant="danger" confirm={tc("confirmDelete")} />
          )}
        </div>
      </div>
    </>
  );
}
