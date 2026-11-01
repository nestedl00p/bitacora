import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { dueForMachine } from "@bitacora/maintenance";
import { Card } from "@/components/ui";
import { formatDate, formatHours } from "@/lib/format";
import { dueInputsFor, machineHref, openFindings, type TabProps } from "./data";

const DUE_TEXT = { overdue: "text-bad", due_soon: "text-warn", ok: "" } as const;

/** Above the tabs on every tab: the next service, the meter, open findings. */
export async function Glance({ machine, m, now }: Pick<TabProps, "machine" | "m" | "now">) {
  const t = await getTranslations("fleet");
  const tm = await getTranslations("maintenance");
  const ti = await getTranslations("maintenance.inspection");
  const [dueInputs, findings] = await Promise.all([dueInputsFor(m.orgId, machine.id, now), openFindings(m.orgId, machine.id)]);
  const dues = dueForMachine({ id: machine.id, categoryId: machine.category_id }, dueInputs.schedules, dueInputs.services, dueInputs.readings, now);
  const next = dues.reduce<(typeof dues)[number] | null>((a, d) => (a === null || d.remaining < a.remaining ? d : a), null);
  const last = dueInputs.readings.filter((r) => r.machineId === machine.id).reduce<(typeof dueInputs.readings)[number] | null>((a, r) => (a === null || r.readAt > a.readAt ? r : a), null);
  const bare = (hours: number) => formatHours(hours).replace(" h", "");
  return (
    <Card className="mb-3 py-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
        <dt className="text-muted">{t("nextService")}</dt>
        <dd className={`font-semibold ${next ? DUE_TEXT[next.status] : ""}`}>
          {next ? `${next.name} · ${next.remaining <= 0 ? tm("overdueBy", { hours: bare(-next.remaining) }) : tm("remaining", { hours: bare(next.remaining) })}` : t("noSchedule")}
        </dd>
        <dt className="text-muted">{t("lastReading")}</dt>
        <dd className="font-semibold">{last ? `${formatHours(last.hourMeter)} · ${formatDate(new Date(last.readAt).toISOString(), m.timezone)}` : t("noReadings")}</dd>
        {findings.length > 0 && (
          <>
            <dt className="text-muted">{ti("openFindings")}</dt>
            <dd>
              <Link href={machineHref(machine.id, "mantenimiento")} scroll={false} className={`font-semibold hover:underline ${findings.some((f) => f.rating === "failed") ? "text-bad" : "text-warn"}`}>
                {findings.length}
              </Link>
            </dd>
          </>
        )}
      </dl>
    </Card>
  );
}
