import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { money } from "@bitacora/billing";
import { ActionButton } from "@/components/action-button";
import { FuelForm } from "@/components/fuel-form";
import { LinkedPayments } from "@/components/linked-payments";
import { Badge, Card, PageTitle, SectionTitle } from "@/components/ui";
import { formatDateTime, formatHours } from "@/lib/format";
import { fromLiters, fuelSymbol } from "@/lib/fuel";
import { centsToInput } from "@/lib/money";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { isoToLocalInput } from "@/lib/time";
import { deleteFuel, updateFuel } from "../actions";

export const metadata: Metadata = { title: "Carga de combustible" };

export default async function FuelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = await requireMembership();
  const t = await getTranslations("fuel");
  const tm = await getTranslations("maintenance");
  const td = await getTranslations("downtime");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const { data: f } = await supabase
    .from("fuel_logs")
    .select("id, machine_id, filled_at, liters, hour_meter, cost_cents, source, notes, machines(name)")
    .eq("id", id)
    .eq("org_id", m.orgId)
    .maybeSingle();
  if (!f) notFound();
  const nowInput = isoToLocalInput(new Date(requestTime()).toISOString(), m.timezone);

  return (
    <>
      <PageTitle
        back={{ href: `/flota/${f.machine_id}?seccion=combustible`, label: f.machines?.name ?? "" }}
        action={f.cost_cents === null ? <Badge tone="warn">{tm("noCost")}</Badge> : undefined}
      >
        {f.machines?.name} · {t("amount_value", { amount: fromLiters(Number(f.liters), m.fuelUnit), unit: fuelSymbol(m.fuelUnit) })}
      </PageTitle>
      <div className="space-y-6">
        <Card className="space-y-1 text-sm">
          <p className="text-base font-semibold">{formatDateTime(f.filled_at, m.timezone)}</p>
          {f.hour_meter !== null && <p>{formatHours(Number(f.hour_meter))}</p>}
          <p>{f.cost_cents === null ? t("noCostHint") : money(f.cost_cents)}</p>
          <p className="text-muted">{td(`sources.${f.source}`)}</p>
          {f.notes && <p className="pt-1">{f.notes}</p>}
        </Card>
        <LinkedPayments kind="fuel" id={f.id} orgId={m.orgId} timezone={m.timezone} />
        <section>
          <SectionTitle>{tc("edit")}</SectionTitle>
          <Card>
            <FuelForm
              action={updateFuel.bind(null, f.id)}
              submitLabel={tc("save")}
              maxAt={nowInput}
              unit={m.fuelUnit}
              values={{
                filledAt: isoToLocalInput(f.filled_at, m.timezone),
                amount: String(fromLiters(Number(f.liters), m.fuelUnit)),
                hourMeter: f.hour_meter === null ? "" : String(Number(f.hour_meter)),
                cost: centsToInput(f.cost_cents),
                notes: f.notes ?? "",
              }}
            />
          </Card>
        </section>
        {m.role === "owner" && <ActionButton action={deleteFuel.bind(null, f.id, f.machine_id)} label={t("delete")} variant="danger" confirm={tc("confirmDelete")} />}
      </div>
    </>
  );
}
