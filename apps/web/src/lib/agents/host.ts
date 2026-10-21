import "server-only";
import { type AgentHost, type AgentName, type Budget, priceCall, type RunResult } from "@bitacora/agents";
import type { Database, Json } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";

// The agent runtime's host over Supabase. Always the service-role client: metering, the audit
// log, sessions and drafts are written by the server, never by the signed-in user (RLS has no
// write policies for them). The model never sees this client; its tools read through data
// ports scoped to one org (lib/agents/data.ts). Callers check who's asking before they build a host.

type Admin = SupabaseClient<Database>;

export interface HostOptions {
  orgId: string;
  timezone: string;
  /** What started the work, stored on drafts: a WhatsApp number or user:<uuid>. */
  source: string;
  /** The member who sent a field report. */
  reportedBy?: string | null;
  /** For handoffs: who the owner should call back. */
  customer?: { id: string; name: string; phone: string | null } | null;
}

const check = <T>(r: { data: T; error: { message: string } | null }): NonNullable<T> => {
  if (r.error) throw new Error(r.error.message);
  return r.data as NonNullable<T>;
};

type JsonObject = { [key: string]: Json };

export function agentHost(db: Admin, o: HostOptions): AgentHost {
  return {
    orgId: o.orgId,
    timezone: o.timezone,
    async budget(agent) {
      const data = check(await db.rpc("agent_budget", { p_org: o.orgId, p_agent: agent }));
      return data as unknown as Budget;
    },
    async meter(r) {
      const p = priceCall(r.model, r.usage, { batch: r.batch });
      check(
        await db.from("agent_usage").insert({
          org_id: o.orgId,
          agent: r.agent,
          session_id: r.sessionId,
          model: r.model,
          batch: !!r.batch,
          input_tokens: p.inputTokens,
          output_tokens: p.outputTokens,
          cache_write_tokens: p.cacheWriteTokens,
          cache_read_tokens: p.cacheReadTokens,
          counted_tokens: p.countedTokens,
          cost_microusd: p.costMicrousd,
        }),
      );
    },
    async audit(e) {
      check(
        await db.from("audit_log").insert({
          org_id: o.orgId,
          actor: `agent:${e.agent}`,
          action: "tool_call",
          entity: e.tool,
          entity_id: e.sessionId,
          diff: { input: e.input, ok: e.ok, ...(e.error ? { error: e.error } : {}), trigger: e.trigger } as Json,
        }),
      );
    },
    async createDraft(d) {
      const row = check(
        await db
          .from("agent_drafts")
          .insert({
            org_id: o.orgId,
            agent: d.agent,
            session_id: d.sessionId,
            kind: d.kind,
            summary: d.summary.trim().slice(0, 500) || "—",
            payload: (d.kind === "handoff" && o.customer
              ? { ...d.payload, customer_id: o.customer.id, customer: o.customer.name, phone: o.customer.phone }
              : d.payload) as JsonObject,
            related_id: d.relatedId ?? (d.kind === "handoff" ? (o.customer?.id ?? null) : null),
            source: o.source,
            reported_by: o.reportedBy ?? null,
          })
          .select("id")
          .single(),
      );
      if (d.kind === "handoff") await alertOwners(db, o.orgId, row.id, o.customer?.name ?? o.source, String(d.payload.question ?? d.summary));
      return row.id;
    },
  };
}

/** A handoff reaches the owners at once, through the approved owner_alert template. */
async function alertOwners(db: Admin, orgId: string, draftId: string, customer: string, question: string) {
  const [{ data: org }, { data: owners }] = await Promise.all([
    db.from("orgs").select("name, timezone, whatsapp_enabled").eq("id", orgId).single(),
    db.from("org_members").select("phone_whatsapp").eq("org_id", orgId).eq("role", "owner").not("phone_whatsapp", "is", null),
  ]);
  if (!org?.whatsapp_enabled || !owners?.length) return;
  check(
    await db.from("notifications").insert(
      owners.map((m) => ({
        org_id: orgId,
        channel: "whatsapp" as const,
        template: "owner_alert",
        to: m.phone_whatsapp!,
        payload: { kind: "handoff", draft_id: draftId, customer, question, org: org.name, timezone: org.timezone },
        related_id: draftId,
      })),
    ),
  );
}

// ── Sessions ──────────────────────────────────────────────────────────────────
export interface Session {
  id: string;
  messages: RunResult["messages"];
}

/**
 * The conversation to continue: the newest active one with this subject updated in the last
 * `withinHours`, or a new one. WhatsApp threads restart after a quiet spell, so an old topic
 * doesn't color a new report.
 */
export async function openSession(
  db: Admin,
  o: { orgId: string; agent: AgentName; channel: "dashboard" | "whatsapp" | "job"; subject: string; withinHours?: number; fresh?: boolean },
): Promise<Session> {
  if (!o.fresh) {
    const since = new Date(Date.now() - (o.withinHours ?? 12) * 3_600_000).toISOString();
    const { data } = await db
      .from("agent_sessions")
      .select("id, messages")
      .eq("org_id", o.orgId)
      .eq("agent", o.agent)
      .eq("subject", o.subject)
      .eq("status", "active")
      .gte("updated_at", since)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (data) return { id: data.id, messages: data.messages as unknown as Session["messages"] };
  }
  const row = check(
    await db.from("agent_sessions").insert({ org_id: o.orgId, agent: o.agent, channel: o.channel, subject: o.subject }).select("id").single(),
  );
  return { id: row.id, messages: [] };
}

/** Stores the conversation after a run and adds the run's usage to the session's totals. */
export async function saveSession(db: Admin, id: string, r: RunResult, o: { summary?: string; done?: boolean } = {}) {
  const { data: s } = await db.from("agent_sessions").select("input_tokens, output_tokens, cost_microusd, tool_calls, summary").eq("id", id).single();
  check(
    await db
      .from("agent_sessions")
      .update({
        messages: r.messages as unknown as Json[],
        status: r.status === "capped" ? "capped" : r.status === "error" ? "failed" : o.done ? "done" : "active",
        summary: s?.summary ?? o.summary?.slice(0, 300) ?? null,
        input_tokens: (s?.input_tokens ?? 0) + r.inputTokens,
        output_tokens: (s?.output_tokens ?? 0) + r.outputTokens,
        cost_microusd: (s?.cost_microusd ?? 0) + r.costMicrousd,
        tool_calls: (s?.tool_calls ?? 0) + r.toolCalls,
        last_error: r.error ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id),
  );
}

/** Whether the deployment can call Claude at all (the SDK also reads an `ant auth login` profile, but servers use the key). */
export const aiConfigured = () => !!process.env.ANTHROPIC_API_KEY;
