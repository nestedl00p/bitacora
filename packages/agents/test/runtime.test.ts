import { describe, expect, it } from "vitest";
import { z } from "zod";
import { type AgentSpec, runAgent, runStructured } from "../src/runtime";
import { toolsFor, ToolError } from "../src/tools";
import { MemoryHost, scriptedClient, textBlock, toolUse } from "./fake";

interface Data {
  machines: string[];
}
const tool = toolsFor<Data>();

const spec: AgentSpec<Data> = {
  name: "field_reporter",
  model: "claude-haiku-5-5",
  effort: "low",
  system: "test",
  maxToolCalls: 3,
  tools: [
    tool({
      name: "list",
      description: "list machines",
      input: z.object({}),
      run: async (_, ctx) => ctx.data.machines,
    }),
    tool({
      name: "report",
      description: "draft a report",
      input: z.object({ machine: z.string() }),
      async run(input, ctx) {
        if (!ctx.data.machines.includes(input.machine)) throw new ToolError(`no machine ${input.machine}`);
        return { draft: await ctx.draft({ kind: "downtime", summary: `${input.machine} detenida`, payload: { machine: input.machine } }) };
      },
    }),
    tool({
      name: "boom",
      description: "fails",
      input: z.object({}),
      run: async () => {
        throw new Error("database down");
      },
    }),
  ],
};

const run = (client: ReturnType<typeof scriptedClient>["client"], host = new MemoryHost()) =>
  runAgent({ client, host, agent: spec, data: { machines: ["Retro 3"] }, sessionId: "s1", input: "la retro 3 no arranca", trigger: { channel: "test" } });

describe("runAgent", () => {
  it("loops through tool calls, writes drafts, audits every call and meters every model call", async () => {
    const { client, calls } = scriptedClient([
      { content: [toolUse("list", {})] },
      { content: [toolUse("report", { machine: "Retro 3" })] },
      { content: [textBlock("Anotado: Retro 3 detenida.")] },
    ]);
    const host = new MemoryHost();
    const r = await run(client, host);
    expect(r.status).toBe("done");
    expect(r.text).toBe("Anotado: Retro 3 detenida.");
    expect(r.drafts).toEqual(["draft-1"]);
    expect(host.drafts[0]).toMatchObject({ agent: "field_reporter", sessionId: "s1", kind: "downtime" });
    expect(host.audits.map((a) => [a.tool, a.ok])).toEqual([
      ["list", true],
      ["report", true],
    ]);
    expect(host.audits[0]!.trigger).toEqual({ channel: "test" });
    expect(host.usage).toHaveLength(3);
    expect(r.toolCalls).toBe(2);
    // The system prompt and tools go out on every call; the conversation grows append-only.
    expect(calls[0]!.tools!.map((t) => (t as { name: string }).name)).toEqual(["list", "report", "boom"]);
    expect(calls[2]!.messages.slice(0, calls[1]!.messages.length)).toEqual(calls[1]!.messages);
    expect(r.messages.at(-1)!.role).toBe("assistant");
    expect(r.costMicrousd).toBeGreaterThan(0);
  });

  it("sends invalid input and tool errors back to the model to fix, and hides internal errors", async () => {
    const { client, calls } = scriptedClient([
      { content: [toolUse("report", { machine: 3 }), toolUse("report", { machine: "Retro 9" }), toolUse("boom", {})] },
      { content: [textBlock("¿Cuál máquina?")] },
    ]);
    const host = new MemoryHost();
    const r = await run(client, host);
    expect(r.status).toBe("done");
    const results = calls[1]!.messages.at(-1)!.content as { is_error?: boolean; content: string }[];
    expect(results.map((x) => x.is_error)).toEqual([true, true, true]);
    expect(results[0]!.content).toMatch(/Invalid input: machine/);
    expect(results[1]!.content).toBe("no machine Retro 9");
    expect(results[2]!.content).not.toMatch(/database/);
    expect(host.audits.map((a) => a.ok)).toEqual([false, false, false]);
    expect(host.drafts).toHaveLength(0);
  });

  it("stops at the monthly cap before calling the model", async () => {
    const { client, calls } = scriptedClient([{ content: [toolUse("list", {})] }, { content: [textBlock("ok")] }]);
    const host = new MemoryHost();
    host.budgetLeft = 1000; // the first call uses 1100 tokens
    const r = await run(client, host);
    expect(r.status).toBe("capped");
    expect(r.budget?.reason).toBe("cap_reached");
    expect(calls).toHaveLength(1);
    // The transcript stays valid to resend: the tool call got its result.
    expect(r.messages.at(-1)!.role).toBe("user");
  });

  it("enforces the tool-call limit, giving the model one last turn to answer", async () => {
    const { client } = scriptedClient([
      { content: [toolUse("list", {}), toolUse("list", {})] },
      { content: [toolUse("list", {}), toolUse("list", {})] },
      { content: [toolUse("list", {})] },
    ]);
    const r = await run(client);
    expect(r.status).toBe("tool_limit");
    expect(r.toolCalls).toBe(2);
    const last = r.messages.at(-1)!;
    expect(last.role).toBe("user");
    expect((last.content as { type: string }[])[0]!.type).toBe("tool_result");
  });

  it("never runs a tool call cut off by max_tokens, and handles refusals", async () => {
    const cut = scriptedClient([{ content: [toolUse("report", { machine: "Retro 3" })], stop_reason: "max_tokens" }]);
    const host = new MemoryHost();
    expect((await run(cut.client, host)).status).toBe("max_tokens");
    expect(host.drafts).toHaveLength(0);

    const refused = scriptedClient([{ content: [], stop_reason: "refusal" }]);
    expect((await run(refused.client)).status).toBe("refused");
  });

  it("continues a conversation from its history and asks Sonnet for server-side fallbacks", async () => {
    const { client, calls } = scriptedClient([{ content: [textBlock("Listo")] }]);
    const history = [
      { role: "user" as const, content: "hola" },
      { role: "assistant" as const, content: [{ type: "text" as const, text: "¿Qué máquina?" }] },
    ];
    await runAgent({ client, host: new MemoryHost(), agent: { ...spec, model: "claude-sonnet-5-5" }, data: { machines: [] }, sessionId: null, history, input: "la retro 3", trigger: {} });
    expect(calls[0]!.messages).toHaveLength(3);
    expect(calls[0]).toMatchObject({ fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
  });
});

describe("runStructured", () => {
  const schema = z.object({ summary: z.string() });
  const agent = { name: "owner_copilot" as const, model: "claude-haiku-5-5", effort: "low" as const, system: "s" };

  it("returns the parsed answer and meters the call", async () => {
    const { client } = scriptedClient([{ content: [textBlock('{"summary":"todo bien"}')] }]);
    const host = new MemoryHost();
    const r = await runStructured({ client, host, agent, schema, input: "x" });
    expect(r).toMatchObject({ status: "done", output: { summary: "todo bien" } });
    expect(host.usage).toHaveLength(1);
  });

  it("does not call the model over the cap", async () => {
    const { client, calls } = scriptedClient([]);
    const host = new MemoryHost();
    host.budgetLeft = 0;
    expect((await runStructured({ client, host, agent, schema, input: "x" })).status).toBe("capped");
    expect(calls).toHaveLength(0);
  });
});
