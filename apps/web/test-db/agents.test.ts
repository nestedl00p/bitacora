import { isoToLocal } from "@bitacora/agents";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scriptedClient, textBlock, toolUse } from "../../../packages/agents/test/fake";
import { ORG_A, serviceClient, signIn } from "../../../packages/db/test/local";
import { enqueueWhatsAppAgent, runAgentJobs } from "../src/lib/agents/whatsapp";

// Phase 8 acceptance through the real path, with the model scripted: a WhatsApp message
// becomes a queued job, the agent's tools read the org and write only a pending draft, every
// tool call is in the audit log, every model call is metered, the reply goes to the outbox,
// and the owner applies the draft. (Seed: Miguel +50370008888 is staff of org A; El Roble
// +50370000001 is a customer; org A runs every agent.)

const TZ = "America/El_Salvador";
const RETRO_3 = "a5000000-0000-4000-a000-000000000001";
const MARIO = "a0000000-0000-4000-a000-000000000002";
const run = Date.now().toString(36);
const db = serviceClient();
const cleanup: (() => PromiseLike<unknown>)[] = [];

beforeAll(() => {
  process.env.ANTHROPIC_API_KEY ??= "test-key"; // only checked for presence; the model is scripted
});
afterAll(async () => {
  for (const step of cleanup.reverse()) await step();
});

async function receive(from: string, text: string) {
  const id = `wamid.test.${run}.${Math.random().toString(36).slice(2)}`;
  const { data, error } = await db.rpc("whatsapp_reply", { p_message_id: id, p_from: from, p_payload: null as unknown as string, p_text: text });
  expect(error).toBeNull();
  expect(data).toMatchObject({ result: "ignored" });
  const job = await enqueueWhatsAppAgent(db, { id, from, text, payload: null, media: null });
  expect(job).not.toBeNull();
  cleanup.push(() => db.from("agent_jobs").delete().eq("id", job!));
  return { id, job: job! };
}

describe("WhatsApp field report", () => {
  it("lands as a pending draft the owner applies, with every call audited and metered", async () => {
    const { id, job } = await receive("+50370008888", `la excavadora 3 no arranca desde hace una hora (${run})`);
    // Meta retrying the webhook doesn't queue the message twice.
    expect(await enqueueWhatsAppAgent(db, { id, from: "+50370008888", text: "otra vez", payload: null, media: null })).toBeNull();
    const startedLocal = isoToLocal(new Date(Date.now() - 3_600_000), TZ);
    const { client, calls } = scriptedClient([
      { content: [toolUse("list_machines", {})] },
      { content: [toolUse("report_downtime", { machine_id: RETRO_3, started_at: startedLocal, ended_at: null, reason_code: "repair", notes: `No arranca ${run}` })] },
      { content: [textBlock("Anotado: Excavadora 3 detenida por reparación. El dueño lo revisa.")] },
    ]);
    expect(await runAgentJobs(db, { ids: [job], client })).toEqual({ done: 1, retried: 0, failed: 0 });

    // The model saw the fleet through the tool, scoped to the org.
    const fleet = JSON.parse(((calls[1]!.messages.at(-1)!.content as { content: string }[])[0]!).content) as { name: string }[];
    expect(fleet.map((m) => m.name)).toContain("Excavadora 3");
    expect(fleet.map((m) => m.name)).not.toContain("Excavadora A");

    const { data: j } = await db.from("agent_jobs").select("status, session_id").eq("id", job).single();
    expect(j!.status).toBe("done");
    const session = j!.session_id!;
    cleanup.push(() => db.from("agent_sessions").delete().eq("id", session));

    const { data: drafts } = await db.from("agent_drafts").select("id, kind, status, source, reported_by, payload, related_id").eq("session_id", session);
    expect(drafts).toHaveLength(1);
    expect(drafts![0]).toMatchObject({ kind: "downtime", status: "pending", source: "+50370008888", reported_by: MARIO, related_id: RETRO_3 });
    cleanup.push(() => db.from("agent_drafts").delete().eq("id", drafts![0]!.id));

    const { data: audits } = await db.from("audit_log").select("actor, action, entity, diff").eq("entity_id", session).eq("action", "tool_call").order("id");
    expect(audits!.map((a) => [a.actor, a.entity])).toEqual([
      ["agent:field_reporter", "list_machines"],
      ["agent:field_reporter", "report_downtime"],
    ]);
    expect((audits![1]!.diff as { trigger: { from: string } }).trigger.from).toBe("+50370008888");

    const { data: usage } = await db.from("agent_usage").select("agent, model, cost_microusd").eq("session_id", session);
    expect(usage).toHaveLength(3);
    expect(usage!.every((u) => u.agent === "field_reporter" && u.cost_microusd > 0)).toBe(true);
    cleanup.push(() => db.from("agent_usage").delete().eq("session_id", session));

    const { data: reply } = await db.from("notifications").select("template, to, payload, status").eq("related_id", session).single();
    expect(reply).toMatchObject({ template: "agent_reply", to: "+50370008888", status: "queued", payload: { body: "Anotado: Excavadora 3 detenida por reparación. El dueño lo revisa." } });
    cleanup.push(() => db.from("notifications").delete().eq("related_id", session));

    // Nothing real exists until the owner applies it.
    const { count: before } = await db.from("downtime_events").select("id", { count: "exact", head: true }).eq("notes", `No arranca ${run}`);
    expect(before).toBe(0);
    const staff = await signIn("staff@demo.test");
    expect((await staff.rpc("apply_agent_draft", { p_draft: drafts![0]!.id })).error?.code).toBe("42501");
    const owner = await signIn("owner@demo.test");
    const { data: eventId, error } = await owner.rpc("apply_agent_draft", { p_draft: drafts![0]!.id });
    expect(error).toBeNull();
    cleanup.push(async () => {
      await db.from("notifications").delete().eq("related_id", eventId!);
      await db.from("downtime_events").delete().eq("id", eventId!);
    });
    const { data: event } = await db.from("downtime_events").select("source, reported_by, ended_at, machine_id").eq("id", eventId!).single();
    expect(event).toMatchObject({ source: "whatsapp", reported_by: MARIO, ended_at: null, machine_id: RETRO_3 });
  });
});

describe("WhatsApp customer question", () => {
  it("answers from the customer's own account and hands off what it can't answer", async () => {
    const { job } = await receive("+50370000001", `¿cuánto debo? y quiero extender la excavadora (${run})`);
    const { client, calls } = scriptedClient([
      { content: [toolUse("get_account", {}), toolUse("handoff_to_owner", { question: `Quiere extender la excavadora ${run}`, reason: "extension" })] },
      { content: [textBlock("Su saldo es de $415.30. Le paso su solicitud al dueño.")] },
    ]);
    expect(await runAgentJobs(db, { ids: [job], client })).toMatchObject({ done: 1 });
    const { data: j } = await db.from("agent_jobs").select("session_id").eq("id", job).single();
    const session = j!.session_id!;
    cleanup.push(() => db.from("agent_sessions").delete().eq("id", session));
    cleanup.push(() => db.from("agent_usage").delete().eq("session_id", session));

    // The account tool only saw El Roble's contracts.
    const account = JSON.parse(((calls[1]!.messages.at(-1)!.content as { content: string }[])[0]!).content) as { contracts: { machines: { name: string }[] }[] };
    expect(account.contracts.flatMap((c) => c.machines.map((m) => m.name))).not.toContain("Excavadora 2");

    const { data: handoff } = await db.from("agent_drafts").select("id, kind, status, related_id, payload").eq("session_id", session).single();
    expect(handoff).toMatchObject({ kind: "handoff", status: "pending", related_id: "a6000000-0000-4000-a000-000000000001", payload: { reason: "extension", phone: "+50370000001" } });
    cleanup.push(() => db.from("agent_drafts").delete().eq("id", handoff!.id));

    const { data: alerts } = await db.from("notifications").select("template, to, payload").eq("related_id", handoff!.id);
    expect(alerts).toEqual([{ template: "owner_alert", to: "+50370009999", payload: expect.objectContaining({ kind: "handoff", customer: "Constructora El Roble" }) }]);
    cleanup.push(() => db.from("notifications").delete().eq("related_id", handoff!.id));
    cleanup.push(() => db.from("notifications").delete().eq("related_id", session));
  });

  it("ignores numbers nobody knows, and orgs that don't run the agent", async () => {
    expect(await enqueueWhatsAppAgent(db, { id: `wamid.x.${run}`, from: "+50379999999", text: "hola", payload: null, media: null })).toBeNull();
    await db.from("orgs").update({ agents_enabled: [] }).eq("id", ORG_A);
    try {
      expect(await enqueueWhatsAppAgent(db, { id: `wamid.y.${run}`, from: "+50370008888", text: "hola", payload: null, media: null })).toBeNull();
    } finally {
      await db
        .from("orgs")
        .update({ agents_enabled: ["policy_setup", "field_reporter", "customer_assistant", "excel_import", "billing_reviewer", "collections", "owner_copilot"] })
        .eq("id", ORG_A);
    }
  });
});
