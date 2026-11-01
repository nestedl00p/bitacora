import Link from "next/link";
import { useTranslations } from "next-intl";
import { money } from "@bitacora/billing";
import type { ServiceDue } from "@bitacora/maintenance";
import { Badge, Card, LinkButton, RowLink } from "@/components/ui";
import { formatDate, formatDateTime, formatDuration, formatHours } from "@/lib/format";
import { fromLiters, fuelSymbol, rateIn, type FuelUnit } from "@/lib/fuel";
import type { openFindings, ServiceRowData } from "./data";

/* Rows and cards shown both on the summary tab and on their own tab. */

const CONDITION_TONE = { operational: "good", restricted: "warn", down: "bad" } as const;

const bare = (hours: number) => formatHours(hours).replace(" h", "");

export function DueCard({ due: d }: { due: ServiceDue }) {
  const tm = useTranslations("maintenance");
  return (
    <Card className={d.status === "overdue" ? "border-l-4 border-bad" : d.status === "due_soon" ? "border-l-4 border-warn" : ""}>
      <p className="font-semibold">{d.name}</p>
      {d.includes.length > 0 && <p className="text-sm text-muted">{tm("includes", { names: d.includes.join(", ") })}</p>}
      <p className="text-sm">
        {d.remaining <= 0 ? tm("overdueBy", { hours: bare(-d.remaining) }) : tm("remaining", { hours: bare(d.remaining) })}
        {d.estimatedDays !== null && ` · ${tm("eta", { days: Math.ceil(d.estimatedDays) })}`}
      </p>
      <p className="text-sm text-muted">{tm("nextDue", { hours: bare(d.nextDue) })}</p>
    </Card>
  );
}

export function FindingsCard({ findings, timezone }: { findings: Awaited<ReturnType<typeof openFindings>>; timezone: string }) {
  const ti = useTranslations("maintenance.inspection");
  if (!findings.length) return null;
  return (
    <Card className={`space-y-1.5 border-l-4 ${findings.some((f) => f.rating === "failed") ? "border-bad" : "border-warn"}`}>
      <p className="font-semibold">
        {ti("openFindings")} · {findings.length}
      </p>
      <ul className="space-y-1 text-sm">
        {findings.map((f) => (
          <li key={f.id}>
            <Link href={`/mantenimiento/servicios/${f.maintenance_events?.id}`} className="hover:text-accent">
              <span className="font-medium">{ti(`items.${f.item}`)}</span>
              {f.note && ` · ${f.note}`}
              <span className="text-muted">
                {" · "}
                {ti(`ratingNames.${f.rating}`)}
                {f.maintenance_events && ` · ${formatDate(f.maintenance_events.performed_at, timezone)}`}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

const partsCost = (usages: { quantity: number; unit_cost_cents: number }[]) => usages.reduce((sum, u) => sum + Math.round(Number(u.quantity) * u.unit_cost_cents), 0);

export function ServiceRow({ service: s, timezone }: { service: ServiceRowData; timezone: string }) {
  const tm = useTranslations("maintenance");
  const ti = useTranslations("maintenance.inspection");
  const partsCents = partsCost(s.part_usages);
  const d = s.held;
  const stopped = s.stopped;
  return (
    <RowLink href={`/mantenimiento/servicios/${s.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="text-base font-semibold">
            {s.kind === "repair" ? tm("kinds.repair") : (s.maintenance_schedules?.name ?? tm("kinds.service"))} · {formatDateTime(s.performed_at, timezone)}
          </p>
          <p className="text-muted">
            {formatHours(Number(s.hour_meter))}
            {s.cost_cents !== null &&
              ` · ${partsCents ? tm("costWithParts", { labor: money(s.cost_cents), parts: money(partsCents), total: money(s.cost_cents + partsCents) }) : money(s.cost_cents)}`}
          </p>
          {stopped && (
            <p>
              {tm(stopped.ongoing ? "stoppedOngoing" : "stopped", { total: formatDuration(stopped.totalMs) })}
              {stopped.waitingMs > 0 && ` · ${tm("waitingParts", { time: formatDuration(stopped.waitingMs), work: formatDuration(stopped.workMs) })}`}
            </p>
          )}
          {d && (
            <p className={d.holding ? "text-good" : ""}>
              {d.holding
                ? tm("holding", { days: Math.round(d.days), hours: d.hours === null ? "—" : formatHours(d.hours) })
                : tm("held", { days: Math.round(d.days), hours: d.hours === null ? "—" : formatHours(d.hours) })}
            </p>
          )}
          {s.notes && <p className="truncate">{s.notes}</p>}
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          <Badge tone={s.kind === "repair" ? "bad" : "info"}>{tm(`kinds.${s.kind}`)}</Badge>
          {s.condition && <Badge tone={CONDITION_TONE[s.condition]}>{ti(`conditions.${s.condition}`)}</Badge>}
          {s.cost_cents === null && <Badge tone="warn">{tm("noCost")}</Badge>}
        </div>
      </div>
    </RowLink>
  );
}

export interface FuelRowData {
  id: string;
  filled_at: string;
  liters: number;
  hour_meter: number | null;
  cost_cents: number | null;
  source: string;
}

export function FuelRow({ fill: f, rate, unit, timezone }: { fill: FuelRowData; rate: number | null | undefined; unit: FuelUnit; timezone: string }) {
  const tf = useTranslations("fuel");
  const tm = useTranslations("maintenance");
  const td = useTranslations("downtime");
  const symbol = fuelSymbol(unit);
  return (
    <RowLink href={`/mantenimiento/combustible/${f.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 text-sm">
          <p className="text-base font-semibold">
            {tf("amount_value", { amount: fromLiters(Number(f.liters), unit), unit: symbol })}
            {f.cost_cents !== null && ` · ${money(f.cost_cents)}`}
          </p>
          <p className="text-muted">
            {formatDateTime(f.filled_at, timezone)}
            {f.hour_meter !== null && ` · ${formatHours(Number(f.hour_meter))}`}
            {rate ? ` · ${tf("rate", { rate: rateIn(rate, unit), unit: symbol })}` : ""}
          </p>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1">
          {f.cost_cents === null && <Badge tone="warn">{tm("noCost")}</Badge>}
          <span className="text-xs font-medium text-muted">{td(`sources.${f.source}`)}</span>
        </div>
      </div>
    </RowLink>
  );
}

export function ReadingRow({
  reading: r,
  timezone,
}: {
  reading: { id: string; kind: string; read_at: string; hour_meter: number; flags: string[]; reviewed_at: string | null };
  timezone: string;
}) {
  const tr = useTranslations("readings");
  const tq = useTranslations("qr.readingKinds");
  return (
    <RowLink href={`/lecturas/${r.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="font-semibold">{formatHours(Number(r.hour_meter))}</p>
          <p className="text-sm text-muted">
            {tq(r.kind)} · {formatDateTime(r.read_at, timezone)}
          </p>
        </div>
        {r.flags.length > 0 && !r.reviewed_at && <Badge tone="warn">{tr("needsReview")}</Badge>}
      </div>
    </RowLink>
  );
}

/** "Ver todo" next to a summary list's title. */
export function SeeAll({ href }: { href: string }) {
  const t = useTranslations("fleet");
  return (
    <Link href={href} className="inline-flex min-h-9 items-center gap-1 rounded-lg px-1 text-sm font-semibold text-accent hover:underline">
      {t("seeAll")}
    </Link>
  );
}

/** Grows a list by one page, keeping the scroll position. */
export function ShowMore({ href }: { href: string }) {
  const t = useTranslations("fleet");
  return (
    <LinkButton href={href} scroll={false} className="mt-2 w-full">
      {t("showMore")}
    </LinkButton>
  );
}
