import "server-only";
import { priceCall } from "@bitacora/agents";
import { formatInTimeZone } from "date-fns-tz";
import type { ReadResult } from "@bitacora/photo-reader";
import type { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";

type Admin = ReturnType<typeof createAdminClient>;

/**
 * Records what a dashboard photo check cost. It's metered like the agents so the monthly AI
 * cost per org is complete, but it doesn't count toward the plan's agent token cap (Phase 5
 * gave every plan the photo check; the owner turns it on in Ajustes).
 */
export async function meterPhotoCheck(db: Admin, orgId: string, result: Pick<ReadResult, "model" | "usage">) {
  const p = priceCall(result.model, result.usage);
  const { error } = await db.from("agent_usage").insert({
    org_id: orgId,
    agent: "photo_check",
    model: result.model,
    input_tokens: p.inputTokens,
    output_tokens: p.outputTokens,
    cache_write_tokens: p.cacheWriteTokens,
    cache_read_tokens: p.cacheReadTokens,
    counted_tokens: p.countedTokens,
    cost_microusd: p.costMicrousd,
  });
  if (error) console.error("meter photo check", error.message);
}

type Client = Awaited<ReturnType<typeof createClient>>;

export interface AgentOverview {
  planAgents: string[];
  enabled: string[];
  used: number;
  cap: number;
  costMicrousd: number;
  byAgent: { agent: string; calls: number; countedTokens: number; costMicrousd: number }[];
  paymentPlan: { maxInstallments: number; maxDays: number };
}

/** The org's agents, what its plan allows and this month's usage (owners see usage; RLS hides it from staff). */
export async function loadAgentOverview(db: Client, orgId: string, timezone: string, planId: string): Promise<AgentOverview> {
  const month = `${formatInTimeZone(new Date(), timezone, "yyyy-MM")}-01`;
  const [{ data: org }, { data: plan }, { data: budget }, { data: usage }] = await Promise.all([
    db.from("orgs").select("agents_enabled, payment_plan_max_installments, payment_plan_max_days").eq("id", orgId).single(),
    db.from("plans").select("agents").eq("id", planId).single(),
    db.rpc("agent_budget", { p_org: orgId, p_agent: "owner_copilot" }),
    db.from("agent_usage_monthly").select("agent, calls, counted_tokens, cost_microusd").eq("org_id", orgId).eq("month", month),
  ]);
  const b = (budget ?? { used: 0, cap: 0 }) as { used: number; cap: number };
  const byAgent = (usage ?? []).map((u) => ({ agent: u.agent!, calls: u.calls ?? 0, countedTokens: u.counted_tokens ?? 0, costMicrousd: u.cost_microusd ?? 0 }));
  return {
    planAgents: plan?.agents ?? [],
    enabled: org?.agents_enabled ?? [],
    used: b.used,
    cap: b.cap,
    costMicrousd: byAgent.reduce((s, u) => s + u.costMicrousd, 0),
    byAgent,
    paymentPlan: { maxInstallments: org?.payment_plan_max_installments ?? 0, maxDays: org?.payment_plan_max_days ?? 60 },
  };
}
