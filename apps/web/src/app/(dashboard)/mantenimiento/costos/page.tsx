import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { localDate, yearSummary } from "@bitacora/maintenance";
import { ActionButton } from "@/components/action-button";
import { ActionForm } from "@/components/action-form";
import { MaintenanceTabs } from "@/components/maintenance-tabs";
import { Badge, Card, Disclosure, Field, LinkButton, PageTitle, SectionTitle, Select } from "@/components/ui";
import { loadCostInputs } from "@/lib/costs-data";
import { formatLocalDate } from "@/lib/format";
import { fromLiters, fuelSymbol } from "@/lib/fuel";
import { MAINTENANCE_ONLY } from "@/lib/modules";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { deleteIncome, saveIncome } from "./actions";

export const metadata: Metadata = { title: "Costos por máquina" };

function Row({ label, value, strong = false, tone }: { label: string; value: string; strong?: boolean; tone?: "good" | "bad" }) {
  return (
    <p className={`flex justify-between gap-3 ${strong ? "text-base font-bold" : ""}`}>
      <span className={strong ? "" : "text-muted"}>{label}</span>
      <span className={`${strong ? "" : "font-semibold"} ${tone === "bad" ? "text-bad" : tone === "good" ? "text-good" : ""}`}>{value}</span>
    </p>
  );
}

export default async function CostsPage({ searchParams }: { searchParams: Promise<{ anio?: string }> }) {
  const m = await requireMembership();
  // Income and margins are the owner's.
  if (m.role !== "owner") notFound();
  const t = await getTranslations("costs");
  const tm = await getTranslations("maintenance");
  const current = Number(localDate(requestTime(), m.timezone).slice(0, 4));
  const asked = Number((await searchParams).anio);
  const year = Number.isInteger(asked) && asked >= 2000 && asked <= current + 1 ? asked : current;
  const supabase = await createClient();
  const [inputs, { data: income }] = await Promise.all([
    loadCostInputs(supabase, m.orgId, year, m.timezone),
    supabase
      .from("machine_income")
      .select("id, month, amount_cents, notes, machines(name)")
      .eq("org_id", m.orgId)
      .gte("month", `${year}-01-01`)
      .lte("month", `${year}-12-01`)
      .order("month", { ascending: false }),
  ]);
  const s = yearSummary(inputs, year, m.timezone);
  const active = s.machines.filter((x) => x.expenseCents || x.incomeCents || x.missingCosts);
  const marginTone = (c: number): "good" | "bad" => (c < 0 ? "bad" : "good");

  return (
    <>
      <PageTitle>{tm("title")}</PageTitle>
      <MaintenanceTabs current="costs" owner />
      <div className="space-y-6">
        <div className="flex items-center justify-between gap-2">
          <LinkButton href={`/mantenimiento/costos?anio=${year - 1}`}>‹ {year - 1}</LinkButton>
          <p className="text-2xl font-bold">{year}</p>
          {year < current ? <LinkButton href={`/mantenimiento/costos?anio=${year + 1}`}>{year + 1} ›</LinkButton> : <span className="w-16" />}
        </div>

        <Card className="space-y-1.5 text-sm">
          <SectionTitle action={<LinkButton href={`/mantenimiento/costos/exportar?anio=${year}`} prefetch={false}>{t("csv")}</LinkButton>}>{t("totals")}</SectionTitle>
          <Row label={t("income")} value={money(s.totals.incomeCents)} />
          <Row label={t("services")} value={money(s.totals.serviceCents)} />
          <Row label={t("repairs")} value={money(s.totals.repairCents)} />
          <Row label={t("parts")} value={money(s.totals.partsCents)} />
          <Row label={t("fuel")} value={money(s.totals.fuelCents)} />
          <Row label={t("other")} value={money(s.totals.otherCents)} />
          {s.generalCents > 0 && <Row label={t("general")} value={money(s.generalCents)} />}
          <Row label={t("expense")} value={money(s.totals.expenseCents)} />
          <div className="border-t border-border pt-1.5">
            <Row label={t("margin")} value={money(s.totals.marginCents)} strong tone={marginTone(s.totals.marginCents)} />
          </div>
          {s.unassignedBilledCents !== 0 && <p className="text-xs text-muted">{t("unassigned", { amount: money(s.unassignedBilledCents) })}</p>}
          {s.totals.missingCosts > 0 && <p className="font-medium text-warn">{t("missingCosts", { count: s.totals.missingCosts })}</p>}
          <p className="text-xs text-muted">{MAINTENANCE_ONLY ? t("howManual") : t("how")}</p>
        </Card>

        <section>
          <SectionTitle>{t("perMachine")}</SectionTitle>
          {!active.length && <p className="text-sm text-muted">{t("empty")}</p>}
          <ul className="space-y-2">
            {active.map((x) => (
              <li key={x.machineId}>
                <Card className="space-y-1 text-sm">
                  <div className="flex items-start justify-between gap-3">
                    <Link href={`/flota/${x.machineId}`} className="text-base font-semibold hover:text-accent">
                      {x.name}
                    </Link>
                    <span className={`text-base font-bold ${x.marginCents < 0 ? "text-bad" : "text-good"}`}>{money(x.marginCents)}</span>
                  </div>
                  <Row label={t("income")} value={money(x.incomeCents)} />
                  <Row label={t("expense")} value={money(x.expenseCents)} />
                  <p className="text-xs text-muted">
                    {t("expenseBreakdown", { services: money(x.serviceCents), repairs: money(x.repairCents), parts: money(x.partsCents), fuel: money(x.fuelCents) })}
                    {x.otherCents > 0 && ` · ${t("otherShort", { amount: money(x.otherCents) })}`}
                  </p>
                  <p className="text-xs text-muted">{t("counts", { services: x.services, repairs: x.repairs, amount: fromLiters(x.fuelLiters, m.fuelUnit), unit: fuelSymbol(m.fuelUnit) })}</p>
                  {x.missingCosts > 0 && <Badge tone="warn">{t("missingCosts", { count: x.missingCosts })}</Badge>}
                </Card>
              </li>
            ))}
          </ul>
        </section>

        <section>
          <SectionTitle>{t("manualIncome")}</SectionTitle>
          <p className="mb-2 text-sm text-muted">{t("manualIncomeHint")}</p>
          <Disclosure summary={t("addIncome")} className="mb-2">
            <ActionForm action={saveIncome} submitLabel={t("saveIncome")} reset>
              <div className="grid gap-3 sm:grid-cols-2">
                <Select label={t("machine")} name="machineId" required defaultValue="">
                  <option value="" disabled>
                    {t("chooseMachine")}
                  </option>
                  {inputs.machines.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </Select>
                <Field label={t("month")} name="month" type="month" required min={`${year}-01`} max={`${year}-12`} defaultValue={`${year}-01`} />
                <Field label={t("amount")} name="amount" inputMode="decimal" required />
                <Field label={t("notes")} name="notes" maxLength={1000} />
              </div>
            </ActionForm>
          </Disclosure>
          {!income?.length && <p className="text-sm text-muted">{t("noIncome")}</p>}
          <ul className="divide-y divide-border text-sm">
            {income?.map((i) => (
              <li key={i.id} className="flex items-center justify-between gap-3 py-2">
                <span>
                  <span className="font-semibold">{i.machines?.name}</span> · {formatLocalDate(i.month, m.timezone).replace(/^1 /, "")}
                  {i.notes && <span className="text-muted"> · {i.notes}</span>}
                </span>
                <span className="flex items-center gap-2">
                  <span className="font-semibold">{money(i.amount_cents)}</span>
                  <ActionButton action={deleteIncome.bind(null, i.id)} label={t("removeIncome")} confirm={t("removeIncomeConfirm")} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
