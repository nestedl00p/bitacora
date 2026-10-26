import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { localDate } from "@bitacora/maintenance";
import { EXPENSE_COLUMNS, ExpenseRow } from "@/components/expense-row";
import { MaintenanceTabs } from "@/components/maintenance-tabs";
import { ExpenseForm, TransferForm } from "@/components/payment-forms";
import { Badge, Card, Disclosure, LinkButton, PageTitle, RowLink, SectionTitle } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { loadHolders, loadPaidFor, STALE_DAYS } from "@/lib/payments-data";
import { requestTime, requireMembership, requireUser } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { isoToLocalInput } from "@/lib/time";
import { saveExpense, saveTransfer } from "./actions";

export const metadata: Metadata = { title: "Pagos" };

const RECENT = 40;

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ para?: string }> }) {
  const [m, user] = await Promise.all([requireMembership(), requireUser()]);
  const t = await getTranslations("payments");
  const tm = await getTranslations("maintenance");
  const tp = await getTranslations("parts");
  const para = (await searchParams).para;
  const now = requestTime();
  const year = Number(localDate(now, m.timezone).slice(0, 4));
  const supabase = await createClient();
  const [holders, paidFor, { data: balances }, { data: expenses }, { data: transfers }] = await timedAll("pagos.data", [
    loadHolders(supabase, m.orgId),
    loadPaidFor(supabase, m.orgId, m.timezone, now, {
      maintenance: t("groups.maintenance"),
      orders: t("groups.orders"),
      fuel: t("groups.fuel"),
      machines: t("groups.machines"),
      repair: tm("kinds.repair"),
      service: tm("kinds.service"),
      noSupplier: tp("noSupplier"),
    }),
    supabase.from("fund_balances").select("holder_user_id, holder_name, received_cents, spent_cents, balance_cents, last_received_at, last_spent_at").eq("org_id", m.orgId),
    supabase.from("expenses").select(EXPENSE_COLUMNS).eq("org_id", m.orgId).order("paid_at", { ascending: false }).limit(RECENT),
    supabase
      .from("fund_transfers")
      .select("id, sent_at, amount_cents, holder_user_id, holder_name, source, account, transaction_ref")
      .eq("org_id", m.orgId)
      .order("sent_at", { ascending: false })
      .limit(RECENT),
  ]);
  const nowInput = isoToLocalInput(new Date(now).toISOString(), m.timezone);
  const staleBefore = now - STALE_DAYS * 86_400_000;
  const open = (balances ?? []).filter((b) => (b.balance_cents ?? 0) !== 0).sort((a, b) => (b.balance_cents ?? 0) - (a.balance_cents ?? 0));
  // Staff pay with what they received; the owner most likely records for whoever has money to account for.
  const biggest = open.find((b) => (b.balance_cents ?? 0) > 0);
  const defaultHolder =
    m.role !== "owner"
      ? `user:${user.id}`
      : biggest
        ? biggest.holder_user_id
          ? `user:${biggest.holder_user_id}`
          : `name:${biggest.holder_name}`
        : undefined;
  // Only real links prefill the form.
  const prefill = para && paidFor.some((g) => g.options.some((o) => o.value === para)) ? para : undefined;

  return (
    <>
      <PageTitle>{tm("title")}</PageTitle>
      <MaintenanceTabs current="payments" owner={m.role === "owner"} />
      <div className="space-y-6">
        <section>
          <SectionTitle>{t("balances")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("balancesHint")}</p>
          {!open.length && <p className="text-sm text-muted">{t("noBalances")}</p>}
          <ul className="space-y-2">
            {open.map((b) => {
              const last = Math.max(Date.parse(b.last_received_at ?? "1970-01-01"), Date.parse(b.last_spent_at ?? "1970-01-01"));
              const stale = (b.balance_cents ?? 0) > 0 && last < staleBefore;
              return (
                <li key={`${b.holder_user_id}-${b.holder_name}`}>
                  <Card className="flex items-start justify-between gap-3 text-sm">
                    <div>
                      <p className="text-base font-semibold">{holders.label(b)}</p>
                      <p className="text-muted">{t("balanceLine", { received: money(b.received_cents ?? 0), spent: money(b.spent_cents ?? 0) })}</p>
                      {stale && (
                        <p className="mt-1">
                          <Badge tone="warn">{t("stale", { days: STALE_DAYS })}</Badge>
                        </p>
                      )}
                    </div>
                    <div className="text-right">
                      <p className="text-xs text-muted">{(b.balance_cents ?? 0) >= 0 ? t("toAccount") : t("owedToHolder")}</p>
                      <p className="text-lg font-bold">{money(Math.abs(b.balance_cents ?? 0))}</p>
                    </div>
                  </Card>
                </li>
              );
            })}
          </ul>
        </section>

        <div className="space-y-2">
          <Disclosure summary={t("newExpense")} id="nuevo-gasto" open={!!prefill}>
            <ExpenseForm
              action={saveExpense.bind(null, null)}
              holders={holders.options}
              paidFor={paidFor}
              defaultAt={nowInput}
              values={prefill ? { paidFor: prefill } : undefined}
              defaultHolder={defaultHolder}
              submitLabel={t("saveExpense")}
            />
          </Disclosure>
          {m.role === "owner" && (
            <Disclosure summary={t("newTransfer")}>
              <TransferForm action={saveTransfer.bind(null, null)} holders={holders.options} defaultAt={nowInput} submitLabel={t("saveTransfer")} />
            </Disclosure>
          )}
        </div>

        <section>
          <SectionTitle action={<LinkButton href={`/mantenimiento/pagos/exportar?anio=${year}`} prefetch={false}>{t("csv", { year })}</LinkButton>}>
            {t("expenses")}
          </SectionTitle>
          {!expenses?.length && <p className="text-sm text-muted">{t("noExpenses")}</p>}
          <ul className="space-y-2">
            {expenses?.map((e) => (
              <li key={e.id}>
                <ExpenseRow e={e} timezone={m.timezone} holderLabel={holders.label} />
              </li>
            ))}
          </ul>
        </section>

        <section>
          <SectionTitle>{t("transfers")}</SectionTitle>
          {!transfers?.length && <p className="text-sm text-muted">{t("noTransfers")}</p>}
          <ul className="space-y-2">
            {transfers?.map((x) => (
              <li key={x.id}>
                <RowLink href={`/mantenimiento/pagos/envios/${x.id}`}>
                  <div className="min-w-0 space-y-0.5 text-sm">
                    <p className="flex justify-between gap-3 text-base font-semibold">
                      <span className="truncate">{holders.label(x)}</span>
                      <span className="shrink-0">{money(x.amount_cents)}</span>
                    </p>
                    <p className="text-muted">
                      {formatDate(x.sent_at, m.timezone)} · {t(`sources.${x.source}`)}
                      {x.account && ` · ${x.account}`}
                      {x.transaction_ref && ` · ${x.transaction_ref}`}
                    </p>
                    {x.source !== "company_account" && (
                      <p className="pt-1">
                        <Badge tone="warn">{t("notCompany")}</Badge>
                      </p>
                    )}
                  </div>
                </RowLink>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
