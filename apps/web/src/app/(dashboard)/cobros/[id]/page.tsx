import { money } from "@bitacora/billing";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { BillTable, billLabels } from "@/components/bill-table";
import { PaymentFields } from "@/components/payment-fields";
import { RunReview } from "@/components/run-review";
import { RUN_TONE } from "@/components/run-row";
import { Badge, Card, Checkbox, Disclosure, Field, LinkButton, Notice, PageTitle, Select, SectionTitle } from "@/components/ui";
import { billingTerms, dueOn, runDates, runState, sameResult } from "@/lib/billing/period";
import { loadOrgTerms, loadRunDetail } from "@/lib/billing/run-data";
import { computeRun } from "@/lib/billing/runs";
import { formatDate, formatLocalDate } from "@/lib/format";
import { centsToInput } from "@/lib/money";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { todayLocal } from "@/lib/time";
import { addAdjustment, createRun, deletePayment, deleteRun, issueRun, recalculateRun, recordPayment, removeAdjustment, voidRun } from "../actions";

export const metadata: Metadata = { title: "Cobro" };

export default async function RunPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("billing");
  const tb = await getTranslations("contracts.bill");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const run = await loadRunDetail(supabase, m.orgId, id);
  if (!run) notFound();

  const owner = m.role === "owner";
  const today = todayLocal(m.timezone, new Date(requestTime()));
  const { from, to } = runDates(run.period_start, run.period_end, m.timezone);
  const state = runState(run.status, run.outstandingCents, run.due_on, today);

  // What the period would bill with today's data, to spot drafts that need recalculating and
  // issued runs whose data changed afterwards.
  let live: Awaited<ReturnType<typeof computeRun>> = null;
  if (run.status !== "void") {
    try {
      live = await computeRun(supabase, m.orgId, run.contract_id, from, to, m.timezone, run.id);
    } catch {
      live = null;
    }
  }
  const stale = live && !sameResult(run.result, live.result) ? live.result : null;
  const directPaid = run.payments.reduce((s, p) => s + p.amount_cents, 0);
  // The contract's payment terms (else the org's) set the proposed due date when issuing.
  const terms = run.status === "draft" ? billingTerms(await loadOrgTerms(supabase, m.orgId), run.contracts) : null;
  // The billing reviewer's latest notes, when the org runs it (Phase 8).
  const [{ data: org }, { data: review }] = await Promise.all([
    supabase.from("orgs").select("agents_enabled, plans(agents)").eq("id", m.orgId).single(),
    supabase
      .from("agent_drafts")
      .select("id, status, payload")
      .eq("related_id", run.id)
      .eq("kind", "run_review")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const reviewer = !!org?.agents_enabled.includes("billing_reviewer") && !!org.plans?.agents.includes("billing_reviewer");

  return (
    <>
      <PageTitle back={{ href: "/cobros", label: t("title") }} action={<Badge tone={RUN_TONE[state]}>{t(`status.${state}`)}</Badge>}>
        {run.contracts?.customers?.name}
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          {run.number && <p className="text-base font-bold">{t("number", { number: run.number })}</p>}
          <p>
            {t("detail.contract")}:{" "}
            <Link href={`/contratos/${run.contract_id}`} className="font-semibold underline-offset-4 hover:text-accent hover:underline">
              {run.contracts?.reference ?? run.contracts?.customers?.name}
            </Link>
          </p>
          <p>
            {t("detail.period")}: <span className="font-semibold">{formatLocalDate(from, m.timezone)} – {formatLocalDate(to, m.timezone)}</span>
          </p>
          {run.issued_at && <p className="text-muted">{t("issuedOn", { date: formatDate(run.issued_at, m.timezone) })}</p>}
          {run.due_on && <p className={state === "overdue" ? "font-semibold text-bad" : "text-muted"}>{t("dueOn", { date: formatLocalDate(run.due_on, m.timezone) })}</p>}
        </Card>

        {run.status === "void" && (
          <Notice tone="bad">{t("detail.voided", { date: formatDate(run.voided_at!, m.timezone), reason: run.void_reason ?? "" })}</Notice>
        )}
        {stale && run.status === "draft" && (
          <Notice>
            <p>{t("detail.staleDraft", { amount: money(stale.totalCents) })}</p>
            {owner && <ActionButton action={recalculateRun.bind(null, run.id)} label={t("detail.recalculate")} className="mt-2" />}
          </Notice>
        )}
        {stale && run.status === "issued" && <Notice tone="info">{t("detail.staleIssued", { amount: money(stale.totalCents) })}</Notice>}

        <Card>
          <BillTable
            result={run.result}
            labels={{ ...billLabels(tb, run.result), warnings: run.status === "draft" ? t("detail.warningsDraft") : tb("warnings") }}
          />
        </Card>

        {run.status === "draft" && reviewer && (
          <RunReview runId={run.id} result={run.result} review={review ?? null} owner={owner} canReview={!stale} />
        )}

        <div className="flex flex-wrap gap-2">
          <LinkButton href={`/cobros/${run.id}/pdf`} target="_blank">
            {t("detail.pdf")}
          </LinkButton>
          {owner && run.status === "draft" && !stale && <ActionButton action={recalculateRun.bind(null, run.id)} label={t("detail.recalculate")} />}
        </div>

        <section>
          <SectionTitle>{t("adjustments.title")}</SectionTitle>
          {run.adjustments.length === 0 && <p className="text-sm text-muted">{t("adjustments.empty")}</p>}
          <ul className="divide-y divide-border">
            {run.adjustments.map((a) => (
              <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <span>{a.reason}</span>
                <span className="flex items-center gap-3">
                  <span className={`font-medium tabular-nums ${a.amount_cents < 0 ? "text-good" : ""}`}>{money(a.amount_cents)}</span>
                  {owner && run.status === "draft" && (
                    <ActionButton action={removeAdjustment.bind(null, run.id, a.id)} label={tc("remove")} confirm={tc("confirmDelete")} />
                  )}
                </span>
              </li>
            ))}
          </ul>
          {run.status !== "draft" && run.adjustments.length > 0 && <p className="mt-1 text-xs text-muted">{t("adjustments.frozen")}</p>}
          {owner && run.status === "draft" && (
            <Disclosure summary={t("adjustments.add")} className="mt-2">
              <ActionButton action={addAdjustment.bind(null, run.id)} label={t("adjustments.add")} variant="primary">
                <p className="text-sm text-muted">{t("adjustments.hint")}</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Select label={t("adjustments.kind")} name="kind" defaultValue="discount">
                    <option value="discount">{t("adjustments.discount")}</option>
                    <option value="charge">{t("adjustments.charge")}</option>
                  </Select>
                  <Field label={t("adjustments.amount")} name="amount" inputMode="decimal" required placeholder="0.00" />
                </div>
                <Field label={t("adjustments.reason")} name="reason" required minLength={3} maxLength={300} hint={t("adjustments.reasonHint")} />
              </ActionButton>
            </Disclosure>
          )}
        </section>

        {run.status === "issued" && (
          <section>
            <SectionTitle>{t("payments.title")}</SectionTitle>
            <Card className="space-y-3">
              {run.payments.length === 0 && <p className="text-sm text-muted">{t("payments.empty")}</p>}
              <ul className="divide-y divide-border">
                {run.payments.map((p) => (
                  <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                    <span>
                      {formatDate(p.paid_at, m.timezone)} · {t(`payments.methods.${p.method}`)}
                      {p.reference && <span className="text-muted"> · {p.reference}</span>}
                    </span>
                    <span className="flex items-center gap-3">
                      <span className="font-medium tabular-nums">{money(p.amount_cents)}</span>
                      {owner && <ActionButton action={deletePayment.bind(null, p.id)} label={tc("remove")} confirm={tc("confirmDelete")} />}
                    </span>
                  </li>
                ))}
              </ul>
              <dl className="space-y-1 border-t border-border pt-2 text-sm">
                <div className="flex justify-between">
                  <dt className="text-muted">{t("payments.total")}</dt>
                  <dd className="tabular-nums">{money(run.total_cents)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted">{t("payments.paid")}</dt>
                  <dd className="tabular-nums">{money(run.paidCents)}</dd>
                </div>
                <div className="flex items-baseline justify-between border-t-2 border-foreground pt-2 text-base font-bold">
                  <dt>{t("payments.outstanding")}</dt>
                  <dd className={`text-xl tabular-nums ${run.outstandingCents > 0 ? "" : "text-good"}`}>{money(run.outstandingCents)}</dd>
                </div>
              </dl>
              {run.paidCents > directPaid && <p className="text-xs text-muted">{t("payments.fromCredit", { amount: money(run.paidCents - directPaid) })}</p>}
            </Card>
            {owner && run.outstandingCents > 0 && (
              <Disclosure summary={t("payments.record")} className="mt-2">
                <ActionButton action={recordPayment.bind(null, run.contract_id)} label={t("payments.record")} variant="primary">
                  <input type="hidden" name="runId" value={run.id} />
                  <PaymentFields defaultAmount={centsToInput(run.outstandingCents)} today={today} />
                </ActionButton>
              </Disclosure>
            )}
          </section>
        )}

        {owner && run.status === "draft" && (
          <Card className="space-y-3">
            <SectionTitle>{t("detail.issueTitle")}</SectionTitle>
            <p className="text-sm text-muted">{t("detail.issueHint")}</p>
            <ActionButton action={issueRun.bind(null, run.id)} label={t("detail.issue")} variant="primary">
              <Field label={t("detail.dueOn")} name="vence" type="date" required defaultValue={dueOn(today, terms!.termsDays)} min={today} />
            </ActionButton>
            <ActionButton action={deleteRun.bind(null, run.id)} label={t("detail.delete")} variant="danger" confirm={tc("confirmDelete")} />
          </Card>
        )}

        {owner && run.status === "issued" && (
          <Card className="space-y-3 border-dashed">
            <SectionTitle>{t("detail.voidTitle")}</SectionTitle>
            <p className="text-sm text-muted">{t("detail.voidHint")}</p>
            <ActionButton action={voidRun.bind(null, run.id)} label={t("detail.void")} variant="danger" confirm={tc("confirmDelete")}>
              <Field label={t("detail.voidReason")} name="reason" required minLength={3} maxLength={500} />
              <Checkbox label={t("detail.rerun")} name="rerun" defaultChecked />
            </ActionButton>
          </Card>
        )}

        {owner && run.status === "void" && (
          <ActionButton action={createRun.bind(null, run.contract_id)} label={t("detail.newDraft")}>
            <input type="hidden" name="desde" value={from} />
            <input type="hidden" name="hasta" value={to} />
          </ActionButton>
        )}
      </div>
    </>
  );
}
