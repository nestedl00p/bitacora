import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { dueForMachine, fuelRates, localDate, yearSummary } from "@bitacora/maintenance";
import { DowntimeRow } from "@/components/downtime-row";
import { Card, LinkButton, SectionTitle } from "@/components/ui";
import { loadCostInputs } from "@/lib/costs-data";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { dueInputsFor, LATEST, loadServices, machineHref, openFindings, type TabProps } from "./data";
import { DueCard, FindingsCard, FuelRow, ReadingRow, SeeAll, ServiceRow } from "./rows";

/** The default tab: what needs doing, this year's numbers, and the latest of each list. */
export async function SummaryTab({ machine, m, now }: TabProps) {
  const t = await getTranslations("fleet");
  const td = await getTranslations("downtime");
  const tm = await getTranslations("maintenance");
  const tf = await getTranslations("fuel");
  const tr = await getTranslations("readings");
  const tk = await getTranslations("costs");
  const supabase = await createClient();
  const year = Number(localDate(now, m.timezone).slice(0, 4));
  const retired = machine.status === "retired";
  const [dueInputs, findings, services, { data: events }, { data: fuel }, { data: readings }, costs] = await timedAll("machine.resumen", [
    dueInputsFor(m.orgId, machine.id, now),
    openFindings(m.orgId, machine.id),
    loadServices(m.orgId, machine.id, LATEST, now),
    supabase
      .from("downtime_events")
      .select("id, started_at, ended_at, reason_code, customer_status, source, notes, contracts(customers(name))")
      .eq("machine_id", machine.id)
      .eq("org_id", m.orgId)
      .order("started_at", { ascending: false })
      .limit(LATEST),
    // One more than shown, so the oldest shown fill has one before it to get its rate from.
    supabase
      .from("fuel_logs")
      .select("id, filled_at, liters, hour_meter, cost_cents, source")
      .eq("machine_id", machine.id)
      .eq("org_id", m.orgId)
      .order("filled_at", { ascending: false })
      .limit(LATEST + 1),
    supabase
      .from("usage_readings")
      .select("id, kind, read_at, hour_meter, flags, reviewed_at")
      .eq("machine_id", machine.id)
      .eq("org_id", m.orgId)
      .order("read_at", { ascending: false })
      .limit(LATEST),
    m.role === "owner" ? loadCostInputs(supabase, m.orgId, year, m.timezone, machine.id) : Promise.resolve(null),
  ]);
  // Only the services that need attention; the whole schedule is on the maintenance tab.
  const dues = dueForMachine({ id: machine.id, categoryId: machine.category_id }, dueInputs.schedules, dueInputs.services, dueInputs.readings, now).filter(
    (d) => d.status !== "ok",
  );
  const fills = (fuel ?? []).map((f) => ({ id: f.id, machineId: machine.id, filledAt: Date.parse(f.filled_at), liters: Number(f.liters), hourMeter: f.hour_meter === null ? null : Number(f.hour_meter) }));
  const rates = fuelRates(fills, dueInputs.readings);
  const summary = costs ? yearSummary(costs, year, m.timezone).machines[0] : null;

  return (
    <div className="space-y-6">
      {!retired && (
        <div className="grid grid-cols-2 gap-2">
          <LinkButton href={machineHref(machine.id, "paros", { nuevo: true })}>{td("new")}</LinkButton>
          <LinkButton href={machineHref(machine.id, "mantenimiento", { nuevo: true })}>{t("newService")}</LinkButton>
          <LinkButton href={machineHref(machine.id, "combustible", { nuevo: true })}>{tf("new")}</LinkButton>
          <LinkButton href={machineHref(machine.id, "lecturas", { nuevo: true })}>{tr("new")}</LinkButton>
        </div>
      )}

      {(dues.length > 0 || findings.length > 0) && (
        <section className="space-y-2">
          <SectionTitle action={<SeeAll href={machineHref(machine.id, "mantenimiento")} />}>{t("needsAttention")}</SectionTitle>
          {dues.map((d) => (
            <DueCard key={d.scheduleId} due={d} />
          ))}
          <FindingsCard findings={findings} timezone={m.timezone} />
        </section>
      )}

      {summary && (
        <section>
          <SectionTitle action={<LinkButton href={`/mantenimiento/costos?anio=${year}`}>{tk("report")}</LinkButton>}>{tk("thisYear", { year })}</SectionTitle>
          <Card className="space-y-1 text-sm">
            <p className="flex justify-between">
              <span>{tk("income")}</span>
              <span className="font-semibold">{money(summary.incomeCents)}</span>
            </p>
            <p className="flex justify-between text-muted">
              <span>{tk("expenseBreakdown", { services: money(summary.serviceCents), repairs: money(summary.repairCents), parts: money(summary.partsCents), fuel: money(summary.fuelCents) })}</span>
            </p>
            <p className="flex justify-between">
              <span>{tk("expense")}</span>
              <span className="font-semibold">{money(summary.expenseCents)}</span>
            </p>
            <p className="flex justify-between border-t border-border pt-1 text-base">
              <span className="font-semibold">{tk("margin")}</span>
              <span className={`font-bold ${summary.marginCents < 0 ? "text-bad" : "text-good"}`}>{money(summary.marginCents)}</span>
            </p>
            {summary.missingCosts > 0 && <p className="text-warn">{tk("missingCosts", { count: summary.missingCosts })}</p>}
          </Card>
        </section>
      )}

      <section>
        <SectionTitle action={services.rows.length > 0 && <SeeAll href={machineHref(machine.id, "mantenimiento")} />}>{t("latestServices")}</SectionTitle>
        {!services.rows.length && <p className="text-sm text-muted">{tm("logEmpty")}</p>}
        <ul className="space-y-2">
          {services.rows.map((s) => (
            <li key={s.id}>
              <ServiceRow service={s} timezone={m.timezone} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle action={!!events?.length && <SeeAll href={machineHref(machine.id, "paros")} />}>{t("latestDowntime")}</SectionTitle>
        {!events?.length && <p className="text-sm text-muted">{td("empty")}</p>}
        <ul className="space-y-2">
          {events?.map((e) => (
            <li key={e.id}>
              <DowntimeRow event={e} timezone={m.timezone} now={now} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle action={!!fuel?.length && <SeeAll href={machineHref(machine.id, "combustible")} />}>{t("latestFuel")}</SectionTitle>
        {!fuel?.length && <p className="text-sm text-muted">{tf("empty")}</p>}
        <ul className="space-y-2">
          {fuel?.slice(0, LATEST).map((f) => (
            <li key={f.id}>
              <FuelRow fill={f} rate={rates.get(f.id)} unit={m.fuelUnit} timezone={m.timezone} />
            </li>
          ))}
        </ul>
      </section>

      <section>
        <SectionTitle action={!!readings?.length && <SeeAll href={machineHref(machine.id, "lecturas")} />}>{t("latestReadings")}</SectionTitle>
        {!readings?.length && <p className="text-sm text-muted">{tr("empty")}</p>}
        <ul className="space-y-2">
          {readings?.map((r) => (
            <li key={r.id}>
              <ReadingRow reading={r} timezone={m.timezone} />
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
