import { resultFingerprint } from "@bitacora/agents";
import { money } from "@bitacora/billing";
import { getTranslations } from "next-intl/server";
import { resolveDraft } from "@/app/(dashboard)/atencion/actions";
import { reviewRun } from "@/app/(dashboard)/cobros/actions";
import { ActionButton } from "./action-button";
import { Badge, Card, SectionTitle } from "./ui";

export interface ReviewDraft {
  id: string;
  status: string;
  payload: unknown;
}

/** The billing reviewer's notes on a draft run, and whether they still describe its numbers. */
export async function RunReview({
  runId,
  result,
  review,
  owner,
  canReview,
}: {
  runId: string;
  result: unknown;
  review: ReviewDraft | null;
  owner: boolean;
  canReview: boolean;
}) {
  const t = await getTranslations("agents.review");
  const ta = await getTranslations("agents");
  const p = (review?.payload ?? {}) as { fingerprint?: string; total_cents?: number; verdict?: string; findings?: { severity: string; message: string }[] };
  const stale = review && p.fingerprint !== resultFingerprint(result);
  return (
    <Card className="space-y-2">
      <SectionTitle action={review?.status === "pending" && <Badge tone={p.verdict === "ok" ? "good" : "warn"}>{ta(`kinds.run_review`)}</Badge>}>{t("title")}</SectionTitle>
      {!review || review.status !== "pending" ? (
        <p className="text-sm text-muted">{t("none")}</p>
      ) : (
        <>
          {stale && <p className="text-sm text-warn">{t("stale", { total: money(p.total_cents ?? 0) })}</p>}
          {p.findings?.length ? (
            <ul className="space-y-1.5 text-sm">
              {p.findings.map((f, i) => (
                <li key={i} className="flex gap-2">
                  <span aria-hidden className={f.severity === "warning" ? "text-warn" : "text-info"}>
                    ●
                  </span>
                  {f.message}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm font-medium text-good">{t("ok")}</p>
          )}
        </>
      )}
      {owner && (
        <div className="flex flex-wrap gap-2">
          {canReview && <ActionButton action={reviewRun.bind(null, runId)} label={t("now")} pendingLabel={t("working")} />}
          {review?.status === "pending" && <ActionButton action={resolveDraft.bind(null, review.id, "dismissed")} label={ta("dismiss")} />}
        </div>
      )}
    </Card>
  );
}
