import { money } from "@bitacora/billing";
import { getTranslations } from "next-intl/server";
import { formatDate, formatEndDate } from "@/lib/format";
import { Badge, RowLink, type Tone } from "./ui";

const TONE: Record<string, Tone> = { active: "good", draft: "warn", closed: "neutral", cancelled: "neutral" };

export interface ContractSummary {
  id: string;
  status: "draft" | "active" | "closed" | "cancelled";
  start_at: string;
  end_at: string | null;
  reference: string | null;
  policy_snapshot: unknown;
  customers: { name: string } | null;
  contract_machines: { machines: { name: string } | null }[];
}

/** `balanceCents`: issued bills minus payments (negative is credit); left out where it doesn't apply. */
export async function ContractRow({ contract: c, timezone, balanceCents }: { contract: ContractSummary; timezone: string; balanceCents?: number }) {
  const t = await getTranslations("contracts");
  const machines = [...new Set(c.contract_machines.map((cm) => cm.machines?.name).filter(Boolean))];
  return (
    <RowLink href={`/contratos/${c.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">
            {c.customers?.name}
            {c.reference && <span className="font-normal text-muted"> · {c.reference}</span>}
          </p>
          <p className="text-sm text-muted">
            {formatDate(c.start_at, timezone)} – {c.end_at ? formatEndDate(c.end_at, timezone) : t("openEnded")} ·{" "}
            {(c.policy_snapshot as { name?: string }).name}
          </p>
          <p className="truncate text-sm">{machines.join(", ")}</p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={TONE[c.status]}>{t(`statusBadge.${c.status}`)}</Badge>
          {!!balanceCents && (
            <p className={`text-xs font-semibold tabular-nums ${balanceCents > 0 ? "" : "text-good"}`}>
              {balanceCents > 0 ? t("balance", { amount: money(balanceCents) }) : t("credit", { amount: money(-balanceCents) })}
            </p>
          )}
        </div>
      </div>
    </RowLink>
  );
}
