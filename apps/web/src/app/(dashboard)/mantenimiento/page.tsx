import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MaintenanceTabs } from "@/components/maintenance-tabs";
import { Badge, PageTitle, RowLink, type Tone } from "@/components/ui";
import { formatHours } from "@/lib/format";
import { loadMachineDue } from "@/lib/maintenance-data";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Mantenimiento" };

const TONE: Record<string, Tone> = { overdue: "bad", due_soon: "warn", ok: "good" };

export default async function MaintenancePage() {
  const m = await requireMembership();
  const t = await getTranslations("maintenance");
  const tf = await getTranslations("fleet");
  const machines = (await loadMachineDue(await createClient(), m.orgId, m.timezone, requestTime()))
    .filter((x) => x.status !== "retired")
    .sort((a, b) => (a.primary?.remaining ?? 1e9) - (b.primary?.remaining ?? 1e9));

  return (
    <>
      <PageTitle>{t("title")}</PageTitle>
      <MaintenanceTabs current="machines" owner={m.role === "owner"} />
      {!machines.length && <p className="text-muted">{t("empty")}</p>}
      <ul className="space-y-2">
        {machines.map((machine) => {
          const due = machine.primary;
          return (
            <li key={machine.id}>
              <RowLink href={`/flota/${machine.id}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-base font-semibold">{machine.name}</p>
                    <p className="text-sm text-muted">
                      {machine.hourMeter !== null ? t("current", { hours: formatHours(machine.hourMeter).replace(" h", "") }) : t("noMeter")}
                    </p>
                    {due && (
                      <p className="text-sm font-medium">
                        {due.name}
                        {due.includes.length > 0 && <span className="font-normal text-muted"> · {t("includes", { names: due.includes.join(", ") })}</span>}
                      </p>
                    )}
                    {due && (
                      <p className="text-sm">
                        {due.remaining <= 0 ? t("overdueBy", { hours: formatHours(-due.remaining).replace(" h", "") }) : t("remaining", { hours: formatHours(due.remaining).replace(" h", "") })}
                        {due.estimatedDays !== null && ` · ${t("eta", { days: Math.ceil(due.estimatedDays) })}`}
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {due && <Badge tone={TONE[due.status]}>{t(`status.${due.status}`)}</Badge>}
                    <Badge tone={machine.status === "down" ? "bad" : machine.status === "rented" ? "info" : "neutral"}>
                      {tf(`status.${machine.status}`)}
                    </Badge>
                  </div>
                </div>
              </RowLink>
            </li>
          );
        })}
      </ul>
    </>
  );
}
