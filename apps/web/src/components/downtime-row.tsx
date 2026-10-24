import { getTranslations } from "next-intl/server";
import { formatDateTime, formatDuration } from "@/lib/format";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { Badge, RowLink, type Tone } from "./ui";

export const CONFIRMATION_TONE: Record<string, Tone> = { pending: "neutral", confirmed: "good", disputed: "bad" };

export interface DowntimeSummary {
  id: string;
  started_at: string;
  ended_at: string | null;
  reason_code: string;
  customer_status: "pending" | "confirmed" | "disputed";
  source: string;
  notes: string | null;
  /** What the customer wrote after disputing over WhatsApp. */
  customer_note?: string | null;
  machines?: { name: string } | null;
  contracts?: { customers: { name: string } | null } | null;
}

/** One downtime event in a list, linking to its page. */
export async function DowntimeRow({
  event: e,
  timezone,
  now,
  showMachine = false,
}: {
  event: DowntimeSummary;
  timezone: string;
  now: number;
  showMachine?: boolean;
}) {
  const t = await getTranslations("downtime");
  const reason = t.has(`reasons.${e.reason_code}`) ? t(`reasons.${e.reason_code}`) : e.reason_code;
  const end = e.ended_at ? Date.parse(e.ended_at) : now;
  const customer = e.contracts?.customers?.name;
  return (
    <RowLink href={`/paros/${e.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="truncate text-base font-semibold">
            {showMachine && e.machines ? `${e.machines.name} · ` : ""}
            {reason}
          </p>
          <p className="text-muted">
            {formatDateTime(e.started_at, timezone)} – {e.ended_at ? formatDateTime(e.ended_at, timezone) : t("ongoing")} ·{" "}
            {formatDuration(end - Date.parse(e.started_at))}
          </p>
          {(customer || e.notes) && <p className="truncate">{[customer, e.notes].filter(Boolean).join(" · ")}</p>}
          {e.customer_note && <p className="truncate font-medium text-bad">{t("customerNoteShort", { note: e.customer_note })}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {!e.ended_at && <Badge tone="warn">{t("open")}</Badge>}
          {!MAINTENANCE_ONLY && <Badge tone={CONFIRMATION_TONE[e.customer_status]}>{t(`customerStatus.${e.customer_status}`)}</Badge>}
          <span className="text-xs font-medium text-muted">{t(`sources.${e.source}`)}</span>
        </div>
      </div>
    </RowLink>
  );
}
