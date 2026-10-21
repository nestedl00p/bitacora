import type Anthropic from "@anthropic-ai/sdk";
import type { AgentHost, AuditEntry, Budget, UsageRecord } from "../src/runtime";
import type { DraftInput } from "../src/tools";

// A scripted Messages API and an in-memory host, so the runtime is tested without the network.

type Block = Anthropic.Beta.BetaContentBlock;
type Turn = { content: Block[]; stop_reason?: Anthropic.Beta.BetaStopReason; model?: string };

export const textBlock = (text: string): Block => ({ type: "text", text, citations: null }) as Block;
export const toolUse = (name: string, input: unknown, id = `tu_${name}_${Math.random().toString(36).slice(2, 8)}`): Block =>
  ({ type: "tool_use", id, name, input, caller: { type: "direct" } }) as unknown as Block;

export function scriptedClient(turns: (Turn | ((params: Anthropic.Beta.MessageCreateParams) => Turn))[]) {
  const calls: Anthropic.Beta.MessageCreateParams[] = [];
  const message = (params: Anthropic.Beta.MessageCreateParams): Anthropic.Beta.BetaMessage => {
    calls.push(JSON.parse(JSON.stringify(params)));
    const next = turns.shift();
    if (!next) throw new Error("script ran out of turns");
    const turn = typeof next === "function" ? next(params) : next;
    const usesTools = turn.content.some((b) => b.type === "tool_use");
    return {
      id: `msg_${calls.length}`,
      type: "message",
      role: "assistant",
      model: turn.model ?? (params.model as string),
      content: turn.content,
      stop_reason: turn.stop_reason ?? (usesTools ? "tool_use" : "end_turn"),
      stop_sequence: null,
      usage: { input_tokens: 1000, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
    } as unknown as Anthropic.Beta.BetaMessage;
  };
  const client = {
    beta: {
      messages: {
        create: async (params: Anthropic.Beta.MessageCreateParams) => message(params),
        parse: async (params: Anthropic.Beta.MessageCreateParams) => {
          const m = message(params);
          const text = m.content.find((b) => b.type === "text");
          return { ...m, parsed_output: text && text.type === "text" ? JSON.parse(text.text) : null };
        },
      },
    },
  } as unknown as Anthropic;
  return { client, calls };
}

export class MemoryHost implements AgentHost {
  orgId = "org-1";
  timezone = "America/El_Salvador";
  budgetLeft = Number.POSITIVE_INFINITY;
  used = 0;
  usage: UsageRecord[] = [];
  audits: AuditEntry[] = [];
  drafts: (DraftInput & { id: string; agent: string; sessionId: string | null })[] = [];

  async budget(): Promise<Budget> {
    const allowed = this.used < this.budgetLeft;
    return { allowed, reason: allowed ? null : "cap_reached", used: this.used, cap: this.budgetLeft };
  }
  async meter(record: UsageRecord) {
    this.usage.push(record);
    this.used += record.usage.input_tokens + record.usage.output_tokens;
  }
  async audit(entry: AuditEntry) {
    this.audits.push(entry);
  }
  async createDraft(d: DraftInput & { agent: string; sessionId: string | null }) {
    const id = `draft-${this.drafts.length + 1}`;
    this.drafts.push({ ...d, id });
    return id;
  }
}
