import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, PageTitle } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { requestTime, requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { timedAll } from "@/lib/timing";
import { closeDowntime } from "../../paros/actions";
import { limitOf, sectionOf, type Section, type TabProps } from "./data";
import { Glance } from "./glance";
import { DowntimeTab, FuelTab, ReadingsTab } from "./lists";
import { MachineTab } from "./machine";
import { MachineTabs } from "./machine-tabs";
import { MaintenanceTab } from "./maintenance";
import { SummaryTab } from "./summary";

export const metadata: Metadata = { title: "Máquina" };

const TONE = { available: "good", rented: "info", down: "bad", retired: "neutral" } as const;

const TABS = {
  resumen: SummaryTab,
  mantenimiento: MaintenanceTab,
  paros: DowntimeTab,
  combustible: FuelTab,
  lecturas: ReadingsTab,
  maquina: MachineTab,
} satisfies Record<Section, (props: TabProps) => Promise<ReactNode>>;

/*
  Title, an open stop, the glance card and the tab bar stay put; the tab below loads on its own,
  so tapping a tab shows its skeleton at once instead of freezing on the old one.
*/
export default async function MachinePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ seccion?: string; n?: string; nuevo?: string }>;
}) {
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const section = sectionOf(query.seccion);
  const m = await requireMembership();
  const t = await getTranslations("fleet");
  const td = await getTranslations("downtime");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const now = requestTime();
  const [{ data: machine }, { data: open }, { count: toReview }] = await timedAll("machine.head", [
    supabase.from("machines").select("id, name, serial, status, category_id, qr_token").eq("id", id).eq("org_id", m.orgId).maybeSingle(),
    supabase
      .from("downtime_events")
      .select("id, started_at, reason_code")
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .is("ended_at", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("usage_readings")
      .select("id", { count: "exact", head: true })
      .eq("machine_id", id)
      .eq("org_id", m.orgId)
      .overlaps("flags", ["decreased", "impossible_jump", "off_shift_use", "photo_mismatch"])
      .is("reviewed_at", null),
  ]);
  if (!machine) notFound();

  const Tab = TABS[section];
  const props: TabProps = { machine, m, now, limit: limitOf(query.n), adding: query.nuevo === "1" };

  return (
    <>
      <PageTitle back={{ href: "/flota", label: t("title") }} action={<Badge tone={TONE[machine.status]}>{t(`status.${machine.status}`)}</Badge>}>
        {machine.name}
      </PageTitle>
      {open && (
        <Card className="mb-3 space-y-2 border-l-4 border-bad bg-bad-soft/40">
          <p className="font-semibold">
            {td("openSince", { date: formatDateTime(open.started_at, m.timezone) })} ·{" "}
            {td.has(`reasons.${open.reason_code}`) ? td(`reasons.${open.reason_code}`) : open.reason_code}
          </p>
          <ActionButton action={closeDowntime.bind(null, open.id)} label={td("closeNow")} variant="primary" />
          <p className="text-xs text-muted">{td("closeNowHint")}</p>
        </Card>
      )}
      <Suspense fallback={<div className="mb-3 h-[4.5rem] animate-pulse rounded-2xl border border-border bg-surface shadow-card" />}>
        <Glance machine={machine} m={m} now={now} />
      </Suspense>
      <MachineTabs id={machine.id} current={section} marks={{ paros: open ? "bad" : undefined, lecturas: toReview ? "warn" : undefined }} />
      <Suspense key={section} fallback={<TabSkeleton label={tc("loading")} />}>
        <Tab {...props} />
      </Suspense>
    </>
  );
}

function TabSkeleton({ label }: { label: string }) {
  return (
    <ul role="status" aria-label={label} className="animate-pulse space-y-2">
      {Array.from({ length: 3 }, (_, i) => (
        <li key={i} className="h-24 rounded-2xl border border-border bg-surface shadow-card" />
      ))}
    </ul>
  );
}
