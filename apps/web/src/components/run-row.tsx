import { money } from "@bitacora/billing";
import { getTranslations } from "next-intl/server";
import type { RunState } from "@/lib/billing/period";
import { formatLocalDate } from "@/lib/format";
import { Badge, RowLink, type Tone } from "./ui";

export const RUN_TONE: Record<RunState, Tone> = { draft: "warn", void: "neutral", paid: "good", overdue: "bad", pending: "info" };

export interface RunSummary {
  id: string;
  number: number | null;
  state: RunState;
  customer: string | null;
  /** Local dates, inclusive. */
  from: string;
  to: string;
  totalCents: number;
  outstandingCents: number;
  dueOn: string | null;
}

/** One billing run in a list: who, which period, how much, and where it stands. */
export async function RunRow({ run: r, timezone, showCustomer = true }: { run: RunSummary; timezone: string; showCustomer?: boolean }) {
  const t = await getTranslations("billing");
  const owed = r.state === "pending" || r.state === "overdue";
  return (
    <RowLink href={`/cobros/${r.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="truncate text-base font-semibold">
            {showCustomer ? r.customer : `${formatLocalDate(r.from, timezone)} – ${formatLocalDate(r.to, timezone)}`}
            {showCustomer && r.number && <span className="font-normal text-muted"> · {t("number", { number: r.number })}</span>}
          </p>
          {!showCustomer && r.number && <p className="text-muted">{t("number", { number: r.number })}</p>}
          {showCustomer && (
            <p className="text-muted">
              {formatLocalDate(r.from, timezone)} – {formatLocalDate(r.to, timezone)}
            </p>
          )}
          {owed && r.dueOn && <p className={r.state === "overdue" ? "font-semibold text-bad" : "text-muted"}>{t("dueOn", { date: formatLocalDate(r.dueOn, timezone) })}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={RUN_TONE[r.state]}>{t(`status.${r.state}`)}</Badge>
          <p className={`text-sm font-semibold tabular-nums ${r.state === "void" ? "text-muted line-through" : ""}`}>{money(r.totalCents)}</p>
          {owed && r.outstandingCents !== r.totalCents && <p className="text-xs tabular-nums text-muted">{t("outstandingAmount", { amount: money(r.outstandingCents) })}</p>}
        </div>
      </div>
    </RowLink>
  );
}
