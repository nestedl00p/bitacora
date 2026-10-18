import { calculate } from "@bitacora/billing";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadBillingInput } from "../src/index";
import { ORG_A, STAFF_PIN, serviceClient, signIn } from "./local";

// Phase 6 acceptance through the API: down → customer confirms on WhatsApp → up → bill, with no
// one in the office touching it. The field reports go through the QR functions, the prompts are
// queued by the database, "sending" is what the outbox job does to a row, and the customer's
// button press arrives through the webhook function. (Org A sends WhatsApp in the seed.)
const run = Date.now().toString(36);
const TZ = "America/El_Salvador";
const DAY_RATE = 10_000;
const PHONE = `+5037${String(Date.now()).slice(-7)}`;

const localDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ms));
const today = localDate(Date.now());
const dayOffset = (n: number) => localDate(Date.parse(`${today}T12:00:00-06:00`) + n * 86_400_000);
const midnight = (date: string) => new Date(`${date}T00:00:00-06:00`).toISOString();

const cleanup: (() => PromiseLike<unknown>)[] = [];
afterAll(async () => {
  for (const step of cleanup.reverse()) await step();
});

describe("down → WhatsApp confirm → up → bill", () => {
  it("credits the downtime the customer confirmed, without manual steps", async () => {
    const owner = await signIn("owner@demo.test");
    const service = serviceClient();

    const { data: policyId } = await owner.rpc("save_policy", {
      p_org: ORG_A,
      p_policy: null as unknown as string,
      p_name: `WhatsApp API ${run}`,
      p_config: {
        schemaVersion: 1,
        name: `WhatsApp API ${run}`,
        rates: { day: DAY_RATE },
        cascade: false,
        rounding: "prorate",
        billableWeekdays: [0, 1, 2, 3, 4, 5, 6],
        minimum: { unit: "day", value: 0 },
      },
    });
    const { data: machine } = await owner.from("machines").insert({ org_id: ORG_A, name: `Grúa ${run}` }).select("id, qr_token").single();
    const { data: contractId, error: contractError } = await owner.rpc("create_contract", {
      p_org: ORG_A,
      p: {
        customer: { name: `Cliente WhatsApp ${run}`, phone_whatsapp: PHONE },
        policy_id: policyId,
        start_at: midnight(dayOffset(-6)),
        sign: true,
        machines: [{ machine_id: machine!.id }],
      },
    });
    expect(contractError).toBeNull();
    cleanup.push(
      () => owner.rpc("close_contract", { p_contract: contractId!, p_end_at: new Date().toISOString() }),
      () => owner.from("machines").update({ status: "retired" }).eq("id", machine!.id),
    );

    const { data: holidays } = await owner.from("holidays").select("date").eq("org_id", ORG_A);
    const billable = (dates: string[]) => dates.filter((d) => !holidays!.some((h) => h.date === d)).length;
    const bill = async () => calculate((await loadBillingInput(owner, ORG_A, contractId!, dayOffset(-6), dayOffset(-1), TZ))!);
    const before = await bill();

    const report = (p: Record<string, string>) => service.rpc("qr_report", { p_token: machine!.qr_token, p_pin: STAFF_PIN, p_ip: "test", p });
    const prompts = async () =>
      (
        await owner
          .from("notifications")
          .select("id, template, status, to, payload, related_id, replied_at")
          .eq("to", PHONE)
          .order("created_at")
      ).data!;
    /** What the outbox job does once Meta accepts a message. */
    const markSent = (id: string) =>
      service.from("notifications").update({ status: "sent", sent_at: new Date().toISOString(), provider_message_id: `wamid.${run}.${id}` }).eq("id", id);

    // 1. The machine stops (an offline report, synced now): the customer is asked.
    expect((await report({ id: randomUUID(), kind: "down", at: midnight(dayOffset(-3)), reason: "repair" })).data).toMatchObject({ result: "opened" });
    const [opened] = await prompts();
    expect(opened).toMatchObject({ template: "downtime_opened", status: "queued", payload: { machine: `Grúa ${run}`, reason_code: "repair" } });
    await markSent(opened!.id);

    // 2. The customer presses Confirmar.
    const reply = await service.rpc("whatsapp_reply", {
      p_message_id: `wamid.${run}.in1`,
      p_from: PHONE,
      p_payload: `dt:${opened!.id}:c`,
      p_text: null as unknown as string,
    });
    expect(reply.data).toMatchObject({ result: "confirmed", event_id: opened!.related_id });

    // 3. The machine runs again: the customer gets the close, and the confirmation stands.
    expect((await report({ id: randomUUID(), kind: "up", at: midnight(dayOffset(-1)) })).data).toMatchObject({ result: "closed" });
    expect((await prompts()).map((p) => p.template)).toEqual(["downtime_opened", "reply_confirmed", "downtime_closed"]);
    const { data: event } = await owner.from("downtime_events").select("customer_status, customer_replied_at").eq("id", opened!.related_id!).single();
    expect(event!.customer_status).toBe("confirmed");
    expect(event!.customer_replied_at).not.toBeNull();

    // 4. The bill credits the two days.
    const creditedDays = billable([dayOffset(-3), dayOffset(-2)]);
    const after = await bill();
    expect(after.lines.find((l) => l.code === "downtime_credit")?.amountCents ?? 0).toBe(-creditedDays * DAY_RATE);
    expect(after.subtotalCents).toBe(before.subtotalCents - creditedDays * DAY_RATE);
    expect(after.warnings.map((w) => w.code)).not.toContain("DOWNTIME_PENDING_CONFIRMATION");
  });

  it("keeps the webhook functions away from signed-in users", async () => {
    const owner = await signIn("owner@demo.test");
    const res = await owner.rpc("whatsapp_reply", { p_message_id: `x.${run}`, p_from: PHONE, p_payload: "x", p_text: "x" });
    expect(res.error?.code).toBe("42501");
    expect((await owner.rpc("claim_notifications", { p_limit: 1 })).error?.code).toBe("42501");
  });
});
