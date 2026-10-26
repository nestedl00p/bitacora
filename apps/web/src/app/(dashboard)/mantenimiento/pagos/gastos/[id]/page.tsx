import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { ccfLabel } from "@/components/expense-row";
import { ExpenseForm } from "@/components/payment-forms";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { centsToInput } from "@/lib/money";
import { loadHolders, loadPaidFor } from "@/lib/payments-data";
import { requestTime, requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteExpense, saveExpense } from "../../actions";

export const metadata: Metadata = { title: "Gasto" };

export default async function ExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations("payments");
  const tm = await getTranslations("maintenance");
  const tp = await getTranslations("parts");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const now = requestTime();
  const { data: e } = await supabase
    .from("expenses")
    .select(
      "*, machines(id, name), maintenance_events(id, kind, performed_at, machines(name)), part_orders(id, supplier, reference), fuel_logs(id, liters, filled_at, machines(name))",
    )
    .eq("id", id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!e) notFound();
  const [holders, paidFor] = await Promise.all([
    loadHolders(supabase, m.orgId),
    loadPaidFor(supabase, m.orgId, m.timezone, now, {
      maintenance: t("groups.maintenance"),
      orders: t("groups.orders"),
      fuel: t("groups.fuel"),
      machines: t("groups.machines"),
      repair: tm("kinds.repair"),
      service: tm("kinds.service"),
      noSupplier: tp("noSupplier"),
    }),
  ]);
  const receipt = e.receipt_path ? (await supabase.storage.from("receipts").createSignedUrl(e.receipt_path, 3600)).data?.signedUrl : null;
  const linked = e.maintenance_event_id
    ? `repair:${e.maintenance_event_id}`
    : e.part_order_id
      ? `order:${e.part_order_id}`
      : e.fuel_log_id
        ? `fuel:${e.fuel_log_id}`
        : e.machine_id
          ? `machine:${e.machine_id}`
          : "general";
  // The current link stays selectable even when it's older than the form's list.
  if (linked !== "general" && !paidFor.some((g) => g.options.some((o) => o.value === linked))) {
    paidFor.unshift({ label: t("current"), options: [{ value: linked, label: t("currentLink") }] });
  }
  const canEdit = m.role === "owner" || e.created_by === user.id;
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);

  return (
    <>
      <PageTitle back={{ href: "/mantenimiento/pagos", label: t("title") }} action={e.ccf_number ? undefined : <Badge tone="warn">{t("noCcf")}</Badge>}>
        {e.supplier ?? t("noSupplier")} · {money(e.amount_cents)}
      </PageTitle>
      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">{formatDateTime(e.paid_at, m.timezone)}</p>
          <p>
            {e.paid_with === "fund"
              ? t("paidBy", { name: holders.label(e) })
              : [t("paidDirect"), t(`sources.${e.source!}`), e.account, e.transaction_ref].filter(Boolean).join(" · ")}
          </p>
          {e.ccf_number && <p className="font-semibold">{ccfLabel(e.ccf_number)}</p>}
          {e.supplier_tax_id && <p>{t("taxIdShort", { id: e.supplier_tax_id })}</p>}
          <p>
            {e.maintenance_events ? (
              <Link href={`/mantenimiento/servicios/${e.maintenance_events.id}`} className="text-accent hover:underline">
                {e.maintenance_events.machines?.name} · {tm(`kinds.${e.maintenance_events.kind}`)} · {formatDateTime(e.maintenance_events.performed_at, m.timezone)}
              </Link>
            ) : e.part_orders ? (
              <Link href={`/mantenimiento/pedidos/${e.part_orders.id}`} className="text-accent hover:underline">
                {t("forOrder")}: {e.part_orders.supplier ?? tp("noSupplier")}
                {e.part_orders.reference && ` · ${e.part_orders.reference}`}
              </Link>
            ) : e.fuel_logs ? (
              <Link href={`/mantenimiento/combustible/${e.fuel_logs.id}`} className="text-accent hover:underline">
                {e.fuel_logs.machines?.name} · {Number(e.fuel_logs.liters)} L · {formatDateTime(e.fuel_logs.filled_at, m.timezone)}
              </Link>
            ) : e.machines ? (
              <Link href={`/flota/${e.machines.id}`} className="text-accent hover:underline">
                {t("otherFor", { machine: e.machines.name })}
              </Link>
            ) : (
              <span className="text-muted">{t("general")}</span>
            )}
          </p>
          {e.notes && <p className="pt-1">{e.notes}</p>}
        </Card>

        <section>
          <SectionTitle>{t("receipt")}</SectionTitle>
          {!receipt ? (
            <p className="text-sm text-muted">{t("noReceiptLong")}</p>
          ) : e.receipt_path!.endsWith(".pdf") ? (
            <a href={receipt} target="_blank" rel="noreferrer" className="font-semibold text-accent hover:underline">
              {t("openReceipt")}
            </a>
          ) : (
            <a href={receipt} target="_blank" rel="noreferrer">
              {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed URL from private storage */}
              <img src={receipt} alt={t("receipt")} className="max-h-96 rounded-xl border border-border" />
            </a>
          )}
        </section>

        {canEdit && (
          <section>
            <SectionTitle>{tc("edit")}</SectionTitle>
            <Card>
              <ExpenseForm
                action={saveExpense.bind(null, e.id)}
                holders={holders.options}
                paidFor={paidFor}
                defaultAt={nowInput}
                submitLabel={tc("save")}
                values={{
                  paidAt: isoToLocalInput(e.paid_at, m.timezone),
                  amount: centsToInput(e.amount_cents),
                  paidWith: e.paid_with,
                  holder: e.holder_user_id ? `user:${e.holder_user_id}` : e.holder_name ? `name:${e.holder_name}` : undefined,
                  source: e.source ?? undefined,
                  account: e.account ?? "",
                  transactionRef: e.transaction_ref ?? "",
                  supplier: e.supplier ?? "",
                  ccfNumber: e.ccf_number ?? "",
                  supplierTaxId: e.supplier_tax_id ?? "",
                  paidFor: linked,
                  notes: e.notes ?? "",
                }}
              />
            </Card>
          </section>
        )}
        {m.role === "owner" && <ActionButton action={deleteExpense.bind(null, e.id)} label={t("deleteExpense")} variant="danger" confirm={tc("confirmDelete")} />}
      </div>
    </>
  );
}
