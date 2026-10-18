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

export async function ContractRow({ contract: c, timezone }: { contract: ContractSummary; timezone: string }) {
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
        <Badge tone={TONE[c.status]}>{t(`statusBadge.${c.status}`)}</Badge>
      </div>
    </RowLink>
  );
}
