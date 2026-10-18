import { type BillingResult, money } from "@bitacora/billing";
import { Notice } from "./ui";

export interface BillLabels {
  empty: string;
  subtotal: string;
  tax: string;
  total: string;
  warnings: string;
}

/** Engine lines, totals and warnings, worded as the customer and owner will see them. */
export function BillTable({ result, labels }: { result: BillingResult; labels: BillLabels }) {
  return (
    <div className="space-y-3">
      {result.lines.length === 0 ? (
        <p className="text-sm text-muted">{labels.empty}</p>
      ) : (
        <ul className="divide-y divide-border">
          {result.lines.map((l, i) => (
            <li key={i} className="flex justify-between gap-3 py-2 text-sm">
              <span className={l.amountCents === 0 ? "text-muted" : ""}>{l.explanation_es}</span>
              <span className={`shrink-0 font-medium tabular-nums ${l.amountCents < 0 ? "text-good" : ""}`}>
                {money(l.amountCents)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <dl className="space-y-1 border-t border-border pt-2 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted">{labels.subtotal}</dt>
          <dd className="tabular-nums">{money(result.subtotalCents)}</dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted">{labels.tax}</dt>
          <dd className="tabular-nums">{money(result.taxCents)}</dd>
        </div>
        <div className="mt-1 flex items-baseline justify-between border-t-2 border-foreground pt-2 text-base font-bold">
          <dt>{labels.total}</dt>
          <dd className="text-xl tabular-nums">{money(result.totalCents)}</dd>
        </div>
      </dl>
      {result.warnings.length > 0 && (
        <Notice>
          <p className="font-medium">{labels.warnings}</p>
          <ul className="list-disc pl-5">
            {result.warnings.map((w, i) => (
              <li key={i}>{w.message_es}</li>
            ))}
          </ul>
        </Notice>
      )}
    </div>
  );
}

/** Labels for BillTable from the "contracts.bill" messages. */
export function billLabels(t: (key: string, values?: Record<string, string | number>) => string, result: BillingResult): BillLabels {
  return {
    empty: t("empty"),
    subtotal: t("subtotal"),
    tax: result.pricesIncludeTax ? t("taxIncluded", { rate: result.taxRatePct }) : t("taxExcluded", { rate: result.taxRatePct }),
    total: t("total"),
    warnings: t("warnings"),
  };
}
