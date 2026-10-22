import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { z } from "zod";
import type { AgentName, Effort } from "./names";
import { type CallUsage, priceCall } from "./pricing";
import { type AgentTool, apiTool, type DraftInput, ToolError } from "./tools";

// The shared agent runtime: one manual tool-use loop for every agent. Around each model call
// it checks the org's budget (plan, on/off, monthly token cap) and meters the usage; around
// each tool call it validates the input and writes the audit log. Agents can only read through
// their data port and write drafts. The loop owns these checks, which is why it isn't the SDK's
// tool runner.

type MessageParam = Anthropic.Beta.BetaMessageParam;
type ContentParam = Anthropic.Beta.BetaContentBlockParam;

export interface Budget {
  allowed: boolean;
  reason: "not_in_plan" | "disabled" | "cap_reached" | null;
  used: number;
  cap: number;
}

export interface UsageRecord {
  agent: AgentName;
  sessionId: string | null;
  model: string;
  usage: CallUsage;
  batch?: boolean;
}

export interface AuditEntry {
  agent: AgentName;
  sessionId: string | null;
  tool: string;
  input: unknown;
  ok: boolean;
  error?: string;
  /** What started the run: channel, sender, an excerpt of the message. */
  trigger: Record<string, unknown>;
}

/** What the app gives the runtime for one org. Implemented over Supabase in the web app, in memory in tests and evals. */
export interface AgentHost {
  orgId: string;
  timezone: string;
  budget(agent: AgentName): Promise<Budget>;
  meter(record: UsageRecord): Promise<void>;
  audit(entry: AuditEntry): Promise<void>;
  createDraft(draft: DraftInput & { agent: AgentName; sessionId: string | null }): Promise<string>;
}

export interface AgentSpec<D> {
  name: AgentName;
  model: string;
  effort: Effort;
  /** Byte-stable, so it caches: anything that changes per call goes in the user message. */
  system: string;
  tools: AgentTool<D>[];
  /** Tool calls allowed in one run (one incoming message); the plan's per-conversation limit. */
  maxToolCalls: number;
  maxTokens?: number;
}

export type RunStatus = "done" | "capped" | "tool_limit" | "refused" | "max_tokens" | "error";

export interface RunResult {
  status: RunStatus;
  /** The agent's last words, for the person it's talking to. Empty unless done. */
  text: string;
  /** The conversation including this run, to store and continue. Always valid to resend. */
  messages: MessageParam[];
  drafts: string[];
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  costMicrousd: number;
  budget?: Budget;
  error?: string;
}

export interface RunOptions<D> {
  client: Anthropic;
  host: AgentHost;
  agent: AgentSpec<D>;
  data: D;
  sessionId: string | null;
  /** Earlier turns of this conversation. */
  history?: MessageParam[];
  input: string | ContentParam[];
  trigger: Record<string, unknown>;
  now?: Date;
}

/** Sonnet 5.5 can decline for safety; the server retries on its default fallback model. */
const FALLBACK = { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const };
const withFallback = (model: string) => model.startsWith("claude-sonnet-5-5") || model.startsWith("claude-opus-5-5");

const text = (content: Anthropic.Beta.BetaContentBlock[]) =>
  content
    .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
    .map((b) => b.text)
    .join("\n")
    .trim();

const errorResults = (uses: Anthropic.Beta.BetaToolUseBlock[], message: string): ContentParam[] =>
  uses.map((u) => ({ type: "tool_result", tool_use_id: u.id, is_error: true, content: message }));

const issueText = (e: { issues: { path: PropertyKey[]; message: string }[] }) =>
  e.issues.map((i) => `${i.path.map(String).join(".") || "input"}: ${i.message}`).join("; ");

export async function runAgent<D>(o: RunOptions<D>): Promise<RunResult> {
  const { client, host, agent } = o;
  const now = o.now ?? new Date();
  const messages: MessageParam[] = [...(o.history ?? []), { role: "user", content: o.input }];
  const result: RunResult = { status: "done", text: "", messages, drafts: [], toolCalls: 0, inputTokens: 0, outputTokens: 0, costMicrousd: 0 };
  const tools = agent.tools.map(apiTool);
  const byName = new Map(agent.tools.map((t) => [t.name, t]));
  const ctx = {
    data: o.data,
    timezone: host.timezone,
    now,
    draft: async (d: DraftInput) => {
      const id = await host.createDraft({ ...d, agent: agent.name, sessionId: o.sessionId });
      result.drafts.push(id);
      return id;
    },
  };
  let overLimit = false;

  for (;;) {
    const budget = await host.budget(agent.name);
    if (!budget.allowed) return { ...result, status: "capped", budget };

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await client.beta.messages.create({
        model: agent.model,
        max_tokens: agent.maxTokens ?? 8000,
        system: [{ type: "text", text: agent.system }],
        cache_control: { type: "ephemeral" },
        output_config: { effort: agent.effort },
        tools,
        messages,
        ...(withFallback(agent.model) ? FALLBACK : {}),
      });
    } catch (e) {
      return { ...result, status: "error", error: e instanceof Error ? e.message : String(e) };
    }

    const priced = priceCall(response.model, response.usage);
    result.inputTokens += priced.inputTokens + priced.cacheWriteTokens + priced.cacheReadTokens;
    result.outputTokens += priced.outputTokens;
    result.costMicrousd += priced.costMicrousd;
    await host.meter({ agent: agent.name, sessionId: o.sessionId, model: response.model, usage: response.usage });

    messages.push({ role: "assistant", content: response.content as ContentParam[] });
    const uses = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");

    if (response.stop_reason === "refusal") {
      if (uses.length) messages.push({ role: "user", content: errorResults(uses, "not run") });
      return { ...result, status: "refused" };
    }
    if (response.stop_reason === "pause_turn") continue;
    if (uses.length === 0) {
      return { ...result, status: response.stop_reason === "max_tokens" ? "max_tokens" : "done", text: text(response.content) };
    }
    // A tool input cut off at max_tokens can parse as a valid, truncated object: never run it.
    if (response.stop_reason === "max_tokens" || overLimit) {
      messages.push({ role: "user", content: errorResults(uses, "not run") });
      return { ...result, status: overLimit ? "tool_limit" : "max_tokens" };
    }
    if (result.toolCalls + uses.length > agent.maxToolCalls) {
      // One more turn to answer with what it has; tools again after that ends the run.
      overLimit = true;
      messages.push({ role: "user", content: errorResults(uses, "Tool call limit reached. Answer now with what you already know.") });
      continue;
    }

    const results: ContentParam[] = [];
    for (const use of uses) {
      result.toolCalls++;
      const t = byName.get(use.name);
      let content: string;
      let isError = false;
      if (!t) {
        content = `Unknown tool ${use.name}`;
        isError = true;
      } else {
        const parsed = t.input.safeParse(use.input);
        if (!parsed.success) {
          content = `Invalid input: ${issueText(parsed.error)}`;
          isError = true;
        } else {
          try {
            content = JSON.stringify((await t.run(parsed.data, ctx)) ?? { ok: true });
          } catch (e) {
            // A ToolError is the model's to fix; anything else is ours, and the model only learns it failed.
            content = e instanceof ToolError ? e.message : "Internal error; this tool is unavailable right now.";
            isError = true;
            if (!(e instanceof ToolError)) console.error(`agent ${agent.name} tool ${use.name}`, e);
          }
        }
      }
      await host.audit({
        agent: agent.name,
        sessionId: o.sessionId,
        tool: use.name,
        input: use.input,
        ok: !isError,
        ...(isError ? { error: content.slice(0, 500) } : {}),
        trigger: o.trigger,
      });
      results.push({ type: "tool_result", tool_use_id: use.id, content, ...(isError ? { is_error: true } : {}) });
    }
    messages.push({ role: "user", content: results });
  }
}

export interface StructuredSpec {
  name: AgentName;
  model: string;
  effort: Effort;
  system: string;
  maxTokens?: number;
}

export type StructuredResult<T> =
  | { status: "done"; output: T; costMicrousd: number }
  | { status: "capped"; budget: Budget }
  | { status: "refused" | "unparsed" | "error"; error?: string };

/**
 * One model call with a structured answer, for agents that read and propose in a single step
 * (import mapping, run review, collection messages, the digest). Same budget and metering as
 * the loop; no tools, so nothing to audit beyond the draft the caller saves.
 */
export async function runStructured<S extends z.ZodType>(o: {
  client: Anthropic;
  host: Pick<AgentHost, "budget" | "meter">;
  agent: StructuredSpec;
  schema: S;
  input: string | ContentParam[];
  sessionId?: string | null;
}): Promise<StructuredResult<z.output<S>>> {
  const budget = await o.host.budget(o.agent.name);
  if (!budget.allowed) return { status: "capped", budget };
  let response;
  try {
    response = await o.client.beta.messages.parse({
      model: o.agent.model,
      max_tokens: o.agent.maxTokens ?? 8000,
      system: [{ type: "text", text: o.agent.system }],
      output_config: { effort: o.agent.effort, format: betaZodOutputFormat(o.schema) },
      messages: [{ role: "user", content: o.input }],
      ...(withFallback(o.agent.model) ? FALLBACK : {}),
    });
  } catch (e) {
    return { status: "error", error: e instanceof Error ? e.message : String(e) };
  }
  await o.host.meter({ agent: o.agent.name, sessionId: o.sessionId ?? null, model: response.model, usage: response.usage });
  if (response.stop_reason === "refusal") return { status: "refused" };
  const parsed = o.schema.safeParse(response.parsed_output);
  if (!parsed.success) return { status: "unparsed", error: issueText(parsed.error) };
  return { status: "done", output: parsed.data, costMicrousd: priceCall(response.model, response.usage).costMicrousd };
}
