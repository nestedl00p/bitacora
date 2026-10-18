import { money, PolicySchema } from "@bitacora/billing";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { BillTable, billLabels } from "@/components/bill-table";
import { DowntimeRow } from "@/components/downtime-row";
import { Badge, Button, Card, Disclosure, Field, Notice, PageTitle, SectionTitle, type Tone } from "@/components/ui";
import { draftBill } from "@/lib/billing/draft";
import { formatDate, formatMoment } from "@/lib/format";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isLocalDate, isoToLocalDate, isoToLocalInput, monthBounds, todayLocal } from "@/lib/time";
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

/** The draft bill's default period: the month around today (or the contract's first or last month), clipped to the contract. */
function defaultPeriod(startIso: string, endIso: string | null, tz: string): { from: string; to: string } {
  const today = todayLocal(tz);
  const start = isoToLocalDate(startIso, tz);
  // The contract's last billable local date: the day before an end at midnight.
  const last = endIso ? isoToLocalDate(new Date(Date.parse(endIso) - 1).toISOString(), tz) : null;
  const anchor = today < start ? start : last && today > last ? last : today;
  const month = monthBounds(anchor);
  return { from: month.from < start ? start : month.from, to: last && month.to > last ? last : month.to };
}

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
  const supabase = await createClient();

  const { data: c } = await supabase
    .from("contracts")
    .select(
      "id, status, start_at, end_at, reference, notes, policy_snapshot, customers(id, name), billing_policy_versions(version), contract_machines(id, machine_id, slot, on_rent_at, off_rent_at, rate_overrides, policy_snapshot, machines(name)), extras(id, code, label, unit, quantity, unit_price_cents, charged_at, machines(name))",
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

  const period = defaultPeriod(c.start_at, c.end_at, m.timezone);
  const from = isLocalDate(query.desde) ? query.desde : period.from;
  const to = isLocalDate(query.hasta) && query.hasta >= from ? query.hasta : from > period.to ? from : period.to;
  const [bill, { data: available }, { data: downtime }] = await Promise.all([
    draftBill(supabase, m.orgId, c.id, from, to, m.timezone),
    open
      ? supabase.from("machines").select("id, name, status").eq("org_id", m.orgId).neq("status", "retired").order("name")
      : Promise.resolve({ data: [] }),
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code, customer_status, source, notes, machines(name)")
      .eq("contract_id", c.id)
      .order("started_at", { ascending: false }),
  ]);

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
          </Card>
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
