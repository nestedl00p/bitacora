import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { DraftKind } from "./names";

// The tool registry. A tool is a thin wrapper over a data port the app supplies (scoped to one
// org, and for customers to one customer) plus, for the few that write, ctx.draft — the only
// way an agent writes anything. Tools never see a database client.

export interface DraftInput {
  kind: DraftKind;
  /** One line in Spanish for the owner. */
  summary: string;
  payload: Record<string, unknown>;
  relatedId?: string | null;
}

export interface ToolContext<D> {
  /** The agent's data port: reads, scoped by the app to the org (and customer). */
  data: D;
  timezone: string;
  now: Date;
  /** Saves a pending draft for a person to apply; returns its id. */
  draft(input: DraftInput): Promise<string>;
}

export interface AgentTool<D> {
  name: string;
  description: string;
  input: z.ZodType;
  run(input: unknown, ctx: ToolContext<D>): Promise<unknown>;
}

/** Something the model got wrong that it can fix: sent back as an error result, not thrown. */
export class ToolError extends Error {}

/** A tool builder for one data port: `const t = toolsFor<MyData>(); t({ name, input: z.object(…), run })`. */
export function toolsFor<D>() {
  return <S extends z.ZodType>(t: {
    name: string;
    description: string;
    input: S;
    run: (input: z.output<S>, ctx: ToolContext<D>) => Promise<unknown>;
  }): AgentTool<D> => t as unknown as AgentTool<D>;
}

/** The tool as the Messages API declares it. */
export function apiTool<D>(t: AgentTool<D>): Anthropic.Beta.BetaTool {
  const { $schema: _, ...schema } = z.toJSONSchema(t.input, { io: "input" }) as Record<string, unknown>;
  return { name: t.name, description: t.description, input_schema: schema as Anthropic.Beta.BetaTool.InputSchema };
}

/** A local wall-clock time, "2026-10-21T07:00", in the org's zone. */
export const LocalTime = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/, "use YYYY-MM-DDTHH:mm in the org's local time")
  .describe("Local time in the org's time zone, YYYY-MM-DDTHH:mm");
