import { money, PolicySchema } from "@bitacora/billing";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { BillTable, billLabels } from "@/components/bill-table";
import { DowntimeRow } from "@/components/downtime-row";
import { PaymentFields } from "@/components/payment-fields";
import { RunRow } from "@/components/run-row";
import { Badge, Button, Card, Disclosure, Field, Notice, PageTitle, SectionTitle, Select, type Tone } from "@/components/ui";
import { draftBill } from "@/lib/billing/draft";
import { BillingTermsFields } from "@/components/billing-terms-fields";
import { billingTerms, defaultPeriod, nextPeriod } from "@/lib/billing/period";
import { loadOrgTerms, loadRunSummaries } from "@/lib/billing/run-data";
import { formatDate, formatMoment } from "@/lib/format";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isLocalDate, isoToLocalInput, todayLocal } from "@/lib/time";
import { createRun, deletePayment, recordPayment, updateContractBilling } from "../../cobros/actions";
import {
  addExtra,
  addMachine,
  cancelContract,
  closeContract,
  deleteExtra,
  returnMachine,
  signContract,
} from "../actions";
import { AddMachineForm, ExtraForm } from "./forms";

export const metadata: Metadata = { title: "Contrato" };

const TONE: Record<string, Tone> = { active: "good", draft: "warn", closed: "neutral", cancelled: "neutral" };

export default async function ContractPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ desde?: string; hasta?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const m = await requireMembership();
  const t = await getTranslations("contracts");
  const tb = await getTranslations("contracts.bill");
  const tx = await getTranslations("contracts.extras");
  const tc = await getTranslations("common");
  const td = await getTranslations("downtime");
  const tr = await getTranslations("billing");
  const supabase = await createClient();

  const { data: c } = await supabase
    .from("contracts")
    .select(
      "id, status, start_at, end_at, reference, notes, policy_snapshot, billing_cadence, payment_terms_days, customers(id, name), billing_policy_versions(version), contract_machines(id, machine_id, slot, on_rent_at, off_rent_at, rate_overrides, policy_snapshot, machines(name)), extras(id, code, label, unit, quantity, unit_price_cents, charged_at, machines(name))",
    )
    .eq("id", id)
    .eq("org_id", m.orgId)
    .order("on_rent_at", { referencedTable: "contract_machines" })
    .maybeSingle();
  if (!c) notFound();

  const policy = PolicySchema.parse(c.policy_snapshot);
  const open = c.status === "draft" || c.status === "active";
  const now = requestTime();
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const onRentNow = c.contract_machines.filter((cm) => cm.off_rent_at === null || Date.parse(cm.off_rent_at) > now);

  const today = todayLocal(m.timezone, new Date(now));
  const [runs, orgTerms] = await Promise.all([loadRunSummaries(supabase, m.orgId, m.timezone, today, c.id), loadOrgTerms(supabase, m.orgId)]);
  const terms = billingTerms(orgTerms, c);
  // By default the bill is the next period the contract's cadence hasn't billed yet, so it can be
  // saved as a draft; once everything is billed, the month around today.
  const billedThrough = runs.filter((r) => r.status !== "void").reduce<string | null>((last, r) => (!last || r.to > last ? r.to : last), null);
  const period =
    nextPeriod(terms.cadence, c.start_at, c.end_at, m.timezone, billedThrough) ?? defaultPeriod(c.start_at, c.end_at, m.timezone, today);
  const from = isLocalDate(query.desde) ? query.desde : period.from;
  const to = isLocalDate(query.hasta) && query.hasta >= from ? query.hasta : from > period.to ? from : period.to;
  const [bill, { data: available }, { data: downtime }, { data: payments }, { data: balance }] = await Promise.all([
    draftBill(supabase, m.orgId, c.id, from, to, m.timezone),
    open
      ? supabase.from("machines").select("id, name, status").eq("org_id", m.orgId).neq("status", "retired").order("name")
      : Promise.resolve({ data: [] }),
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code, customer_status, source, notes, machines(name)")
      .eq("contract_id", c.id)
      .order("started_at", { ascending: false }),
    supabase
      .from("payments")
      .select("id, amount_cents, method, paid_at, reference, billing_runs(number, status)")
      .eq("contract_id", c.id)
      .order("paid_at", { ascending: false }),
    supabase.from("contract_balances").select("billed_cents, paid_cents, balance_cents").eq("contract_id", c.id).maybeSingle(),
  ]);
  const owner = m.role === "owner";
  const signed = c.status === "active" || c.status === "closed";
  const owedRuns = runs.filter((r) => r.state === "pending" || r.state === "overdue");

  const rateText = (r: unknown) =>
    Object.entries((r ?? {}) as Record<string, number>)
      .map(([k, v]) => `${money(v)}/${t(`rate.${k}`).toLowerCase()}`)
      .join(" · ");

  return (
    <>
      <PageTitle back={{ href: "/contratos", label: t("title") }} action={<Badge tone={TONE[c.status]}>{t(`statusBadge.${c.status}`)}</Badge>}>
        <Link href={`/clientes/${c.customers?.id}`} className="underline-offset-4 hover:text-accent hover:underline">
          {c.customers?.name}
        </Link>
      </PageTitle>

      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          {c.reference && <p className="font-semibold">{t("detail.reference", { reference: c.reference })}</p>}
          <p className="text-base font-medium">
            {formatMoment(c.start_at, m.timezone)} – {c.end_at ? formatMoment(c.end_at, m.timezone, "end") : t("openEnded")}
          </p>
          <p>
            {t("detail.policy")}:{" "}
            <span className="font-semibold">
              {policy.name} v{c.billing_policy_versions?.version}
            </span>{" "}
            <span className="text-muted">({c.status === "draft" ? t("detail.notFrozen") : t("detail.frozen")})</span>
          </p>
          {c.notes && <p className="text-muted">{c.notes}</p>}
        </Card>

        <Card className="space-y-2 text-sm">
          <SectionTitle>{tr("terms.title")}</SectionTitle>
          <p>
            <span className="font-semibold">{tr("terms.summary", { cadence: tr(`cadence.${terms.cadence}`), days: terms.termsDays })}</span>{" "}
            <span className="text-muted">
              ({c.billing_cadence === null && c.payment_terms_days === null ? tr("terms.fromOrg") : tr("terms.own")})
            </span>
          </p>
          {owner && (
            <Disclosure summary={tr("terms.edit")}>
              <ActionButton action={updateContractBilling.bind(null, c.id)} label={tc("save")}>
                <p className="text-muted">{tr("terms.contractHint")}</p>
                <BillingTermsFields
                  value={{ cadence: c.billing_cadence ?? undefined, termsDays: c.payment_terms_days ?? undefined }}
                  orgDefault={billingTerms(orgTerms, null)}
                />
              </ActionButton>
            </Disclosure>
          )}
        </Card>

        <section>
          <SectionTitle>{t("machines")}</SectionTitle>
          <ul className="space-y-2">
            {c.contract_machines.map((cm) => {
              const still = cm.off_rent_at === null || Date.parse(cm.off_rent_at) > now;
              return (
                <li key={cm.id}>
                  <Card className="space-y-2">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 text-sm">
                        <Link href={`/flota/${cm.machine_id}`} className="text-base font-semibold underline-offset-4 hover:text-accent hover:underline">
                          {cm.machines?.name}
                        </Link>
                        <p className="text-muted">
                          {t("detail.onRentSince", { date: formatMoment(cm.on_rent_at, m.timezone) })}
                          {cm.off_rent_at && ` ${t("detail.until", { date: formatMoment(cm.off_rent_at, m.timezone, "end") })}`}
                        </p>
                        {cm.policy_snapshot !== null && (
                          <p className="text-muted">{t("detail.machinePolicy", { name: (cm.policy_snapshot as { name: string }).name })}</p>
                        )}
                        {cm.rate_overrides !== null && <p>{t("detail.ratesOverride", { rates: rateText(cm.rate_overrides) })}</p>}
                      </div>
                    </div>
                    {open && still && (
                      <details className="group">
                        <summary className="inline-flex min-h-10 cursor-pointer list-none items-center gap-1 text-sm font-semibold text-accent hover:underline [&::-webkit-details-marker]:hidden">
                          {t("detail.return")}
                          <span aria-hidden className="transition-transform group-open:rotate-180">
                            ▾
                          </span>
                        </summary>
                        <ActionButton action={returnMachine.bind(null, c.id, cm.id)} label={t("detail.return")} className="mt-2">
                          <Field label={t("detail.returnAt")} name="at" type="datetime-local" required defaultValue={nowInput} />
                        </ActionButton>
                      </details>
                    )}
                  </Card>
                </li>
              );
            })}
          </ul>
          {open && (
            <Disclosure summary={t("detail.addMachine")} className="mt-2">
              <AddMachineForm
                action={addMachine.bind(null, c.id)}
                machines={available ?? []}
                onRent={onRentNow.map((cm) => ({ id: cm.id, name: cm.machines?.name ?? "" }))}
                defaultAt={nowInput}
              />
            </Disclosure>
          )}
        </section>

        <section>
          <SectionTitle>{tx("title")}</SectionTitle>
          {c.extras.length === 0 && <p className="text-sm text-muted">{tx("empty")}</p>}
          <ul className="divide-y divide-border">
            {c.extras.map((x) => (
              <li key={x.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div>
                  <p className="font-medium">
                    {x.label ?? x.code}
                    {x.machines && <span className="text-muted"> · {x.machines.name}</span>}
                  </p>
                  <p className="text-muted">
                    {x.unit && tx(`units.${x.unit}`)}
                    {x.unit_price_cents !== null && ` · ${money(x.unit_price_cents)}`}
                    {x.quantity !== null && x.unit === "per_unit" && ` × ${x.quantity}`}
                    {x.charged_at && ` · ${formatDate(x.charged_at, m.timezone)}`}
                  </p>
                </div>
                {open && <ActionButton action={deleteExtra.bind(null, c.id, x.id)} label={tc("remove")} confirm={tc("confirmDelete")} />}
              </li>
            ))}
          </ul>
          {open && (
            <Disclosure summary={tx("add")} className="mt-2">
              <ExtraForm
                action={addExtra.bind(null, c.id)}
                catalog={policy.extras}
                machines={c.contract_machines.map((cm) => ({ id: cm.machine_id, name: cm.machines?.name ?? "" }))}
                defaultAt={nowInput}
              />
            </Disclosure>
          )}
        </section>

        <section>
          <SectionTitle>{td("title")}</SectionTitle>
          {!downtime?.length && <p className="text-sm text-muted">{td("empty")}</p>}
          <ul className="space-y-2">
            {downtime?.map((e) => (
              <li key={e.id}>
                <DowntimeRow event={e} timezone={m.timezone} now={now} showMachine />
              </li>
            ))}
          </ul>
        </section>

        <section id="cuenta">
          <SectionTitle>{tb("title")}</SectionTitle>
          <Card className="space-y-4">
            <form className="flex flex-wrap items-end gap-2" action="#cuenta">
              <div className="min-w-36 flex-1">
                <Field label={tb("from")} name="desde" type="date" defaultValue={from} required />
              </div>
              <div className="min-w-36 flex-1">
                <Field label={tb("to")} name="hasta" type="date" defaultValue={to} required />
              </div>
              <Button variant="secondary" small className="min-h-12">
                {tb("calculate")}
              </Button>
            </form>
            {"error" in bill ? (
              <Notice>{tb("error", { message: bill.error })}</Notice>
            ) : (
              <BillTable result={bill.result} labels={billLabels(tb, bill.result)} />
            )}
            <p className="text-xs text-muted">{tb("note")}</p>
            {owner && signed && !("error" in bill) && (
              <ActionButton action={createRun.bind(null, c.id)} label={tr("account.saveDraft")} variant="primary">
                <input type="hidden" name="desde" value={from} />
                <input type="hidden" name="hasta" value={to} />
              </ActionButton>
            )}
          </Card>
        </section>

        <section id="cobros">
          <SectionTitle>{tr("account.title")}</SectionTitle>
          {balance && runs.some((r) => r.status === "issued") && (
            <Card className="mb-2">
              <dl className="grid grid-cols-3 gap-2 text-sm">
                <div>
                  <dt className="text-muted">{tr("account.billed")}</dt>
                  <dd className="font-semibold tabular-nums">{money(balance.billed_cents ?? 0)}</dd>
                </div>
                <div>
                  <dt className="text-muted">{tr("account.paid")}</dt>
                  <dd className="font-semibold tabular-nums">{money(balance.paid_cents ?? 0)}</dd>
                </div>
                <div>
                  <dt className="text-muted">{(balance.balance_cents ?? 0) < 0 ? tr("account.credit") : tr("account.balance")}</dt>
                  <dd className={`text-base font-bold tabular-nums ${(balance.balance_cents ?? 0) > 0 ? "" : "text-good"}`}>
                    {money(Math.abs(balance.balance_cents ?? 0))}
                  </dd>
                </div>
              </dl>
            </Card>
          )}
          {runs.length === 0 && <p className="text-sm text-muted">{tr("account.none")}</p>}
          <ul className="space-y-2">
            {runs.map((r) => (
              <li key={r.id}>
                <RunRow run={r} timezone={m.timezone} showCustomer={false} />
              </li>
            ))}
          </ul>

          <h3 className="mb-1 mt-4 text-sm font-semibold">{tr("payments.title")}</h3>
          {!payments?.length && <p className="text-sm text-muted">{tr("payments.empty")}</p>}
          <ul className="divide-y divide-border">
            {payments?.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                <div>
                  <p className="font-medium">
                    {formatDate(p.paid_at, m.timezone)} · {tr(`payments.methods.${p.method}`)}
                    {p.reference && <span className="font-normal text-muted"> · {p.reference}</span>}
                  </p>
                  <p className="text-muted">
                    {!p.billing_runs
                      ? tr("payments.unassigned")
                      : p.billing_runs.status === "void"
                        ? tr("payments.toVoidRun", { number: p.billing_runs.number ?? 0 })
                        : tr("payments.toRun", { number: p.billing_runs.number ?? 0 })}
                  </p>
                </div>
                <span className="flex items-center gap-3">
                  <span className="font-medium tabular-nums">{money(p.amount_cents)}</span>
                  {owner && <ActionButton action={deletePayment.bind(null, p.id)} label={tc("remove")} confirm={tc("confirmDelete")} />}
                </span>
              </li>
            ))}
          </ul>
          {owner && signed && (
            <Disclosure summary={tr("payments.record")} className="mt-2">
              <ActionButton action={recordPayment.bind(null, c.id)} label={tr("payments.record")} variant="primary">
                <Select label={tr("payments.run")} name="runId" defaultValue={owedRuns.at(-1)?.id ?? ""}>
                  {owedRuns.map((r) => (
                    <option key={r.id} value={r.id}>
                      {tr("number", { number: r.number ?? 0 })} · {tr("outstandingAmount", { amount: money(r.outstandingCents) })}
                    </option>
                  ))}
                  <option value="">{tr("payments.runNone")}</option>
                </Select>
                <PaymentFields today={today} />
              </ActionButton>
            </Disclosure>
          )}
        </section>

        {c.status === "draft" && (
          <div className="flex flex-wrap gap-3">
            <ActionButton action={signContract.bind(null, c.id)} label={t("detail.signContract")} variant="primary" />
            <ActionButton action={cancelContract.bind(null, c.id)} label={t("detail.cancelContract")} variant="danger" confirm={tc("confirmDelete")} />
          </div>
        )}
        {c.status === "active" && (
          <Card className="space-y-2 border-dashed">
            <SectionTitle>{t("detail.closeContract")}</SectionTitle>
            <p className="text-sm text-muted">{t("detail.closeHint")}</p>
            <ActionButton action={closeContract.bind(null, c.id)} label={t("detail.closeContract")} variant="danger" confirm={tc("confirmDelete")}>
              <Field label={t("detail.closeAt")} name="at" type="datetime-local" required defaultValue={nowInput} />
            </ActionButton>
          </Card>
        )}
      </div>
    </>
  );
}
