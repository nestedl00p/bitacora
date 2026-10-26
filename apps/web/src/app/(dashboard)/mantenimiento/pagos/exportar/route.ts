import { localDate } from "@bitacora/maintenance";
import { getTranslations } from "next-intl/server";
import type { NextRequest } from "next/server";
import { yearBounds } from "@/lib/costs-data";
import { expensesCsv } from "@/lib/costs-export";
import { loadHolders } from "@/lib/payments-data";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalDate } from "@/lib/time";

/** CSV of the expenses paid in ?anio, with their CCF numbers. */
export async function GET(request: NextRequest) {
  const m = await requireMembership();
  const year = Number(request.nextUrl.searchParams.get("anio"));
  const current = Number(localDate(Date.now(), m.timezone).slice(0, 4));
  if (!Number.isInteger(year) || year < 2000 || year > current + 1) return new Response("Año no válido", { status: 400 });
  const t = await getTranslations("payments");
  const { from, to } = yearBounds(year, m.timezone);
  const supabase = await createClient();
  const [{ data, error }, holders] = await Promise.all([
    supabase
      .from("expenses")
      .select("paid_at, amount_cents, paid_with, holder_user_id, holder_name, source, account, transaction_ref, supplier, supplier_tax_id, ccf_number, receipt_path, maintenance_event_id, part_order_id, fuel_log_id, notes, machines(name)")
      .eq("org_id", m.orgId)
      .gte("paid_at", from)
      .lt("paid_at", to)
      .order("paid_at"),
    loadHolders(supabase, m.orgId),
  ]);
  if (error) return new Response(error.message, { status: 500 });
  const csv = expensesCsv(
    data.map((e) => ({
      paidOn: isoToLocalDate(e.paid_at, m.timezone),
      amountCents: e.amount_cents,
      supplier: e.supplier,
      supplierTaxId: e.supplier_tax_id,
      ccfNumber: e.ccf_number,
      paidWith: e.paid_with === "fund" ? t("paidBy", { name: holders.label(e) }) : t(`sources.${e.source!}`),
      account: e.account,
      transactionRef: e.transaction_ref,
      machine: e.machines?.name ?? null,
      paidFor: e.maintenance_event_id ? t("forRepair") : e.part_order_id ? t("forOrder") : e.fuel_log_id ? t("forFuel") : e.machines ? t("otherShortLabel") : t("general"),
      receipt: !!e.receipt_path,
      notes: e.notes,
    })),
  );
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="gastos-${year}.csv"`,
      "Cache-Control": "private, no-store",
    },
  });
}
