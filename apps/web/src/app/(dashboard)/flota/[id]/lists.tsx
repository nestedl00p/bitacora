import { getTranslations } from "next-intl/server";
import { averageFuelRate, fuelRates } from "@bitacora/maintenance";
import { DowntimeForm } from "@/components/downtime-form";
import { DowntimeRow } from "@/components/downtime-row";
import { FuelForm } from "@/components/fuel-form";
import { ReadingForm } from "@/components/reading-form";
import { Disclosure } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { fuelSymbol, rateIn } from "@/lib/fuel";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { timedAll } from "@/lib/timing";
import { saveReading } from "../../lecturas/actions";
import { saveFuel } from "../../mantenimiento/combustible/actions";
import { openDowntime } from "../../paros/actions";
import { dueInputsFor, machineHref, PAGE, type TabProps } from "./data";
import { FuelRow, ReadingRow, ShowMore } from "./rows";

/* The tabs that are a form and a list: stops, fuel, readings. */

/** Fills the fuel average covers, however many are shown. */
const AVERAGE_FILLS = 20;

const nowInputOf = (now: number, timezone: string) => isoToLocalInput(new Date(now).toISOString(), timezone);

export async function DowntimeTab({ machine, m, now, limit, adding }: TabProps) {
  const td = await getTranslations("downtime");
  const supabase = await createClient();
  const { data: events } = await supabase
    .from("downtime_events")
    .select("id, started_at, ended_at, reason_code, customer_status, source, notes, contracts(customers(name))")
    .eq("machine_id", machine.id)
    .eq("org_id", m.orgId)
    .order("started_at", { ascending: false })
    .limit(limit + 1);
  const rows = (events ?? []).slice(0, limit);
  const nowInput = nowInputOf(now, m.timezone);
  return (
    <section className="space-y-2">
      {machine.status !== "retired" && (
        <Disclosure summary={td("new")} open={adding}>
          <DowntimeForm
            key={`${rows.find((e) => e.ended_at === null)?.id}-${rows.length}`}
            action={openDowntime.bind(null, machine.id)}
            submitLabel={td("new")}
            maxAt={nowInput}
            values={{ startedAt: nowInput, reason: "" }}
          />
        </Disclosure>
      )}
      {!rows.length && <p className="text-sm text-muted">{td("empty")}</p>}
      <ul className="space-y-2">
        {rows.map((e) => (
          <li key={e.id}>
            <DowntimeRow event={e} timezone={m.timezone} now={now} />
          </li>
        ))}
      </ul>
      {(events?.length ?? 0) > limit && <ShowMore href={machineHref(machine.id, "paros", { n: limit + PAGE })} />}
    </section>
  );
}

export async function FuelTab({ machine, m, now, limit, adding }: TabProps) {
  const tf = await getTranslations("fuel");
  const supabase = await createClient();
  // One more than used, so the oldest fill has one before it to get its rate from.
  const [{ data: fuel }, { data: lastReading }, dueInputs] = await timedAll("machine.combustible", [
    supabase
      .from("fuel_logs")
      .select("id, filled_at, liters, hour_meter, cost_cents, source")
      .eq("machine_id", machine.id)
      .eq("org_id", m.orgId)
      .order("filled_at", { ascending: false })
      .limit(Math.max(limit, AVERAGE_FILLS) + 1),
    supabase.from("usage_readings").select("hour_meter").eq("machine_id", machine.id).eq("org_id", m.orgId).order("read_at", { ascending: false }).limit(1).maybeSingle(),
    dueInputsFor(m.orgId, machine.id, now),
  ]);
  const fills = (fuel ?? []).map((f) => ({ id: f.id, machineId: machine.id, filledAt: Date.parse(f.filled_at), liters: Number(f.liters), hourMeter: f.hour_meter === null ? null : Number(f.hour_meter) }));
  const rates = fuelRates(fills, dueInputs.readings);
  // The average covers the latest AVERAGE_FILLS fills: from the oldest of them, over every one with a rate.
  const averaged = fills.slice(0, AVERAGE_FILLS);
  const avgRate = averageFuelRate(averaged, rates);
  const ratedFills = averaged.filter((x) => rates.get(x.id)).length;
  const fuelSince = averaged.length ? Math.min(...averaged.map((x) => x.filledAt)) : null;
  const rows = (fuel ?? []).slice(0, limit);
  const nowInput = nowInputOf(now, m.timezone);
  return (
    <section className="space-y-2">
      {machine.status !== "retired" && (
        <Disclosure summary={tf("new")} open={adding}>
          <FuelForm
            action={saveFuel.bind(null, machine.id)}
            submitLabel={tf("new")}
            maxAt={nowInput}
            unit={m.fuelUnit}
            values={{ filledAt: nowInput, hourMeter: lastReading ? String(Number(lastReading.hour_meter)) : "" }}
          />
        </Disclosure>
      )}
      {avgRate !== null && (
        <div className="py-1">
          <p className="text-sm font-medium">{tf("average", { rate: rateIn(avgRate, m.fuelUnit), unit: fuelSymbol(m.fuelUnit) })}</p>
          {fuelSince !== null && <p className="text-xs text-muted">{tf("averagePeriod", { fills: ratedFills, date: formatDate(new Date(fuelSince).toISOString(), m.timezone) })}</p>}
        </div>
      )}
      {!rows.length && <p className="text-sm text-muted">{tf("empty")}</p>}
      <ul className="space-y-2">
        {rows.map((f) => (
          <li key={f.id}>
            <FuelRow fill={f} rate={rates.get(f.id)} unit={m.fuelUnit} timezone={m.timezone} />
          </li>
        ))}
      </ul>
      {(fuel?.length ?? 0) > limit && <ShowMore href={machineHref(machine.id, "combustible", { n: limit + PAGE })} />}
    </section>
  );
}

export async function ReadingsTab({ machine, m, now, limit, adding }: TabProps) {
  const tr = await getTranslations("readings");
  const supabase = await createClient();
  const { data: readings } = await supabase
    .from("usage_readings")
    .select("id, kind, read_at, hour_meter, flags, reviewed_at")
    .eq("machine_id", machine.id)
    .eq("org_id", m.orgId)
    .order("read_at", { ascending: false })
    .limit(limit + 1);
  const rows = (readings ?? []).slice(0, limit);
  const nowInput = nowInputOf(now, m.timezone);
  return (
    <section className="space-y-2">
      {machine.status !== "retired" && (
        <Disclosure summary={tr("new")} open={adding}>
          <ReadingForm action={saveReading.bind(null, machine.id)} submitLabel={tr("new")} maxAt={nowInput} values={{ at: nowInput, hourMeter: rows[0] ? String(Number(rows[0].hour_meter)) : "" }} />
        </Disclosure>
      )}
      {!rows.length && <p className="text-sm text-muted">{tr("empty")}</p>}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id}>
            <ReadingRow reading={r} timezone={m.timezone} />
          </li>
        ))}
      </ul>
      {(readings?.length ?? 0) > limit && <ShowMore href={machineHref(machine.id, "lecturas", { n: limit + PAGE })} />}
    </section>
  );
}
