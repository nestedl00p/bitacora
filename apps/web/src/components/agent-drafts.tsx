import { getTranslations } from "next-intl/server";
import { applyDraft, resolveDraft } from "@/app/(dashboard)/atencion/actions";
import { ActionButton } from "./action-button";
import { Badge, Card } from "./ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { formatPhone, waLink } from "@/lib/phone";

export interface DraftRow {
  id: string;
  kind: string;
  summary: string;
  payload: unknown;
  source: string | null;
  created_at: string;
  reporter: string | null;
}

/**
 * Field reports and customer handoffs waiting for the owner, on Atención. Owners apply or
 * dismiss them; staff see what's pending.
 */
export async function AgentDrafts({ drafts, timezone, owner }: { drafts: DraftRow[]; timezone: string; owner: boolean }) {
  const t = await getTranslations("agents");
  return (
    <ul className="space-y-2">
      {drafts.map((d) => {
        const p = (d.payload ?? {}) as {
          question?: string;
          customer?: string;
          phone?: string | null;
          photo_check?: { verification?: string; hourMeter?: number | null };
        };
        const from = d.reporter ?? (d.source?.startsWith("+") ? formatPhone(d.source) : null);
        return (
          <li key={d.id}>
            <Card className="space-y-2">
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold">{d.kind === "handoff" ? (p.customer ?? t("kinds.handoff")) : d.summary}</p>
                <Badge tone={d.kind === "handoff" ? "info" : "warn"}>{t(`kinds.${d.kind}`)}</Badge>
              </div>
              {d.kind === "handoff" && <p className="text-sm">“{p.question ?? d.summary}”</p>}
              {p.photo_check?.verification === "mismatch" && p.photo_check.hourMeter != null && (
                <p className="text-sm font-medium text-warn">{t("photoMismatch", { hours: formatHours(p.photo_check.hourMeter) })}</p>
              )}
              <p className="text-xs text-muted">
                {from ? `${t("from", { source: from })} · ` : ""}
                {formatDateTime(d.created_at, timezone)}
              </p>
              {owner && (
                <div className="flex flex-wrap items-start gap-2">
                  {d.kind === "handoff" ? (
                    <>
                      {p.phone && (
                        <a
                          href={waLink(p.phone)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex min-h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-accent-foreground hover:bg-accent-hover"
                        >
                          {t("replyWhatsApp")}
                        </a>
                      )}
                      <ActionButton action={resolveDraft.bind(null, d.id, "applied")} label={t("done")} />
                    </>
                  ) : (
                    <>
                      <ActionButton action={applyDraft.bind(null, d.id)} label={t("apply")} variant="primary" />
                      <ActionButton action={resolveDraft.bind(null, d.id, "dismissed")} label={t("dismiss")} />
                    </>
                  )}
                </div>
              )}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}
