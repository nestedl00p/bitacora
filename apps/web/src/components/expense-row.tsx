import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { formatDate } from "@/lib/format";
import { Badge, RowLink } from "./ui";

export interface ExpenseSummary {
  id: string;
  paid_at: string;
  amount_cents: number;
  paid_with: "fund" | "direct";
  holder_user_id: string | null;
  holder_name: string | null;
  source: "company_account" | "cash" | "personal" | "other" | null;
  supplier: string | null;
  ccf_number: string | null;
  receipt_path: string | null;
  maintenance_event_id: string | null;
  part_order_id: string | null;
  fuel_log_id: string | null;
  machines: { name: string } | null;
}

/** One expense in a list: supplier and amount, who paid and with what, its CCF. */
export async function ExpenseRow({ e, timezone, holderLabel }: { e: ExpenseSummary; timezone: string; holderLabel: (h: ExpenseSummary) => string }) {
  const t = await getTranslations("payments");
  const what = e.maintenance_event_id ? t("forRepair") : e.part_order_id ? t("forOrder") : e.fuel_log_id ? t("forFuel") : e.machines ? null : t("general");
  return (
    <RowLink href={`/mantenimiento/pagos/gastos/${e.id}`}>
      <div className="min-w-0 space-y-0.5 text-sm">
        <p className="flex justify-between gap-3 text-base font-semibold">
          <span className="truncate">{e.supplier ?? t("noSupplier")}</span>
          <span className="shrink-0">{money(e.amount_cents)}</span>
        </p>
        <p className="text-muted">
          {formatDate(e.paid_at, timezone)} · {e.paid_with === "fund" ? t("paidBy", { name: holderLabel(e) }) : t(`sources.${e.source!}`)}
        </p>
        <p className="truncate">{[e.machines?.name, what].filter(Boolean).join(" · ")}</p>
        <p className="flex flex-wrap items-center gap-2 pt-1">
          {e.ccf_number ? <span className="text-xs font-semibold">{ccfLabel(e.ccf_number)}</span> : <Badge tone="warn">{t("noCcf")}</Badge>}
          {!e.receipt_path && <span className="text-xs text-muted">{t("noReceipt")}</span>}
        </p>
      </div>
    </RowLink>
  );
}

/** "CCF 1187", without doubling a prefix the number already has ("CCF-1187"). */
export const ccfLabel = (number: string) => (/^ccf/i.test(number.trim()) ? number.trim() : `CCF ${number.trim()}`);

export const EXPENSE_COLUMNS =
  "id, paid_at, amount_cents, paid_with, holder_user_id, holder_name, source, supplier, ccf_number, receipt_path, maintenance_event_id, part_order_id, fuel_log_id, machines(name)";
