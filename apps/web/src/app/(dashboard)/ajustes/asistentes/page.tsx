import { AGENTS, formatUsd } from "@bitacora/agents";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ActionButton } from "@/components/action-button";
import { Badge, Card, Field, Notice, PageTitle, RowLink, SectionTitle } from "@/components/ui";
import { aiConfigured } from "@/lib/agents/host";
import { loadAgentOverview } from "@/lib/agents/usage";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { requireMembership } from "@/lib/session";
import { createClient } from "@/lib/supabase/server";
import { savePaymentPlanLimits, setAgent } from "./actions";

export const metadata: Metadata = { title: "Asistentes" };

const tokens = (n: number) => n.toLocaleString("en-US");

export default async function AgentsPage() {
  const m = await requireMembership();
  const t = await getTranslations("agents");
  const ts = await getTranslations("settings");
  const tc = await getTranslations("common");
  const supabase = await createClient();
  const [o, { data: sessions }] = await Promise.all([
    loadAgentOverview(supabase, m.orgId, m.timezone, m.plan.id),
    supabase
      .from("agent_sessions")
      .select("id, agent, channel, subject, summary, status, cost_microusd, updated_at")
      .eq("org_id", m.orgId)
      .order("updated_at", { ascending: false })
      .limit(20),
  ]);
  const owner = m.role === "owner";
  const pct = o.cap > 0 ? Math.min(100, Math.round((100 * o.used) / o.cap)) : 0;

  return (
    <>
      <PageTitle back={{ href: "/ajustes", label: ts("title") }}>{t("title")}</PageTitle>
      <div className="space-y-4">
        <p className="text-sm text-muted">{t("intro")}</p>
        {!aiConfigured() && <Notice tone="warn">{t("noKey")}</Notice>}

        {owner && (
          <Card className="space-y-3">
            <SectionTitle>{t("usage")}</SectionTitle>
            {o.cap > 0 ? (
              <div className="space-y-1.5">
                <p className="text-sm font-medium">{t("tokens", { used: tokens(o.used), cap: tokens(o.cap) })}</p>
                <div className="h-2.5 overflow-hidden rounded-full bg-neutral-soft" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
                  <div className={`h-full rounded-full ${pct >= 100 ? "bg-bad-strong" : pct >= 80 ? "bg-warn" : "bg-accent"}`} style={{ width: `${pct}%` }} />
                </div>
                {o.used >= o.cap && <Notice tone="bad">{t("capReached")}</Notice>}
              </div>
            ) : (
              <p className="text-sm text-muted">{t("noTokens")}</p>
            )}
            <p className="text-lg font-bold">{t("cost", { cost: formatUsd(o.costMicrousd) })}</p>
            <p className="text-xs text-muted">{t("costHint")}</p>
            {o.byAgent.length > 0 && (
              <ul className="divide-y divide-border text-sm">
                {o.byAgent.map((u) => (
                  <li key={u.agent} className="flex items-center justify-between gap-2 py-2">
                    <span className="font-medium">{t.has(`names.${u.agent}`) ? t(`names.${u.agent}`) : u.agent}</span>
                    <span className="text-muted">
                      {t("calls", { count: u.calls })} · {formatUsd(u.costMicrousd)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        <Card>
          <SectionTitle>{ts("agents")}</SectionTitle>
          <ul className="divide-y divide-border">
            {AGENTS.map((agent) => {
              const inPlan = o.planAgents.includes(agent);
              const on = inPlan && o.enabled.includes(agent);
              return (
                <li key={agent} className="space-y-2 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{t(`names.${agent}`)}</span>
                    <Badge tone={on ? "good" : "neutral"}>{on ? t("on") : inPlan ? t("off") : t("notInPlan", { plan: m.plan.name })}</Badge>
                  </div>
                  <p className="text-sm text-muted">{t(`descriptions.${agent}`)}</p>
                  {owner && inPlan && (
                    <ActionButton action={setAgent.bind(null, agent, !on)} label={on ? t("turnOff") : t("turnOn")} variant={on ? "secondary" : "primary"} />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        {o.planAgents.includes("collections") && (
          <Card className="space-y-2">
            <SectionTitle>{t("paymentPlans")}</SectionTitle>
            <p className="text-sm text-muted">{t("paymentPlansHint")}</p>
            {owner ? (
              <ActionButton action={savePaymentPlanLimits} label={tc("save")} variant="primary">
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t("maxInstallments")} name="installments" type="number" min={0} max={12} defaultValue={o.paymentPlan.maxInstallments} required />
                  <Field label={t("maxDays")} name="days" type="number" min={7} max={365} defaultValue={o.paymentPlan.maxDays} required />
                </div>
              </ActionButton>
            ) : (
              <p className="text-sm font-medium">
                {t("maxInstallments")}: {o.paymentPlan.maxInstallments} · {t("maxDays")}: {o.paymentPlan.maxDays}
              </p>
            )}
          </Card>
        )}

        {owner && (
          <section>
            <SectionTitle>{t("sessions")}</SectionTitle>
            {!sessions?.length ? (
              <p className="text-sm text-muted">{t("noSessions")}</p>
            ) : (
              <ul className="space-y-2">
                {sessions.map((s) => (
                  <li key={s.id}>
                    <RowLink href={`/ajustes/asistentes/${s.id}`}>
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate font-semibold">{t(`names.${s.agent}`)}</p>
                        <Badge tone={s.status === "failed" || s.status === "capped" ? "bad" : "neutral"}>{t(`status.${s.status}`)}</Badge>
                      </div>
                      <p className="truncate text-sm">{s.summary ?? (s.subject.startsWith("+") ? formatPhone(s.subject) : t(`channel.${s.channel}`))}</p>
                      <p className="text-xs text-muted">
                        {t(`channel.${s.channel}`)} · {formatDateTime(s.updated_at, m.timezone)} · {formatUsd(s.cost_microusd)}
                      </p>
                    </RowLink>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
      </div>
    </>
  );
}
