import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { HAIKU } from "./names";
import { type AgentHost, runStructured } from "./runtime";
import type { AgentName } from "./names";

// Long WhatsApp threads are summarized instead of resent: past this many messages the stored
// transcript is replaced by a short summary that starts the next turn.

export const MAX_HISTORY_MESSAGES = 24;

type MessageParam = Anthropic.Beta.BetaMessageParam;

const SUMMARY_SYSTEM = `Resumes una conversación de WhatsApp entre un asistente de Bitácora (alquiler de maquinaria) y una persona, para que el asistente la continúe sin el historial completo. En español, máximo 6 líneas: quién es, qué pidió o reportó, qué se registró o respondió, y qué quedó pendiente. Sin saludos ni relleno.`;

/** The transcript as plain lines: what was said, and which tools ran. */
export function transcriptText(messages: MessageParam[]): string {
  const lines: string[] = [];
  for (const m of messages) {
    const blocks = typeof m.content === "string" ? [{ type: "text" as const, text: m.content }] : m.content;
    for (const b of blocks) {
      if (b.type === "text" && b.text.trim()) lines.push(`${m.role === "user" ? "Persona" : "Asistente"}: ${b.text.trim()}`);
      else if (b.type === "tool_use") lines.push(`(Asistente usó ${b.name}: ${JSON.stringify(b.input)})`);
    }
  }
  return lines.join("\n");
}

/**
 * Keeps a conversation short enough to resend. Under the limit it's returned as is; over it, a
 * Haiku summary (metered like the agent's own calls) replaces it and becomes `preamble`, to put
 * before the next message. If the summary can't be made, the conversation simply restarts.
 */
export async function compactHistory(o: {
  client: Anthropic;
  host: Pick<AgentHost, "budget" | "meter">;
  agent: AgentName;
  history: MessageParam[];
  sessionId: string | null;
}): Promise<{ history: MessageParam[]; preamble: string | null }> {
  if (o.history.length <= MAX_HISTORY_MESSAGES) return { history: o.history, preamble: null };
  const r = await runStructured({
    client: o.client,
    host: o.host,
    agent: { name: o.agent, model: HAIKU, effort: "low", system: SUMMARY_SYSTEM, maxTokens: 1000 },
    schema: z.object({ summary: z.string() }),
    input: transcriptText(o.history),
    sessionId: o.sessionId,
  });
  return { history: [], preamble: r.status === "done" ? `Resumen de la conversación anterior: ${r.output.summary.trim()}` : null };
}
