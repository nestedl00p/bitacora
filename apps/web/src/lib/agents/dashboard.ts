import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { type AgentSpec, compactHistory, type RunResult, runAgent } from "@bitacora/agents";
import type { Membership } from "../session";
import { createAdminClient } from "../supabase/admin";
import { agentHost, aiConfigured, openSession, saveSession } from "./host";

// Running an agent for someone signed in to the dashboard. The page checked who they are; the
// data port the caller passes reads as them (RLS); usage, audit, sessions and drafts are
// written by the server.

export type DashboardRun = { ok: true; result: RunResult; sessionId: string } | { ok: false; error: "noKey" | "disabled" | "capped" | "failed" };

export async function runForMember<D>(o: {
  m: Membership;
  userId: string;
  agent: AgentSpec<D>;
  data: D;
  input: string;
  /** A conversation the user continues (the copilot); otherwise each run is its own session. */
  converse?: boolean;
  summary: string;
}): Promise<DashboardRun> {
  if (!aiConfigured()) return { ok: false, error: "noKey" };
  const admin = createAdminClient();
  const client = new Anthropic();
  const host = agentHost(admin, { orgId: o.m.orgId, timezone: o.m.timezone, source: `user:${o.userId}` });
  const budget = await host.budget(o.agent.name);
  if (!budget.allowed) return { ok: false, error: budget.reason === "cap_reached" ? "capped" : "disabled" };

  const session = await openSession(admin, {
    orgId: o.m.orgId,
    agent: o.agent.name,
    channel: "dashboard",
    subject: `user:${o.userId}`,
    fresh: !o.converse,
  });
  const { history, preamble } = await compactHistory({ client, host, agent: o.agent.name, history: session.messages, sessionId: session.id });
  const result = await runAgent({
    client,
    host,
    agent: o.agent,
    data: o.data,
    sessionId: session.id,
    history,
    input: preamble ? `${preamble}\n\n${o.input}` : o.input,
    trigger: { channel: "dashboard", user: o.userId, input: o.summary.slice(0, 300) },
  });
  await saveSession(admin, session.id, result, { summary: o.summary, done: !o.converse });
  if (result.status === "capped") return { ok: false, error: "capped" };
  if (result.status !== "done") return { ok: false, error: "failed" };
  return { ok: true, result, sessionId: session.id };
}

/** Ends the user's open copilot conversation, so the next question starts a new one. */
export async function endConversation(orgId: string, userId: string, agent: AgentSpec<unknown>["name"]) {
  await createAdminClient()
    .from("agent_sessions")
    .update({ status: "done" })
    .eq("org_id", orgId)
    .eq("agent", agent)
    .eq("subject", `user:${userId}`)
    .eq("status", "active");
}
