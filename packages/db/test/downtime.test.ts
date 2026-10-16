import { calculate } from "@bitacora/billing";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadBillingInput } from "../src/index";
import { ORG_A, STAFF_PIN, serviceClient, signIn } from "./local";

// Phase 4 acceptance through the API: a report made offline (device time days before it
// reaches the server) syncs through the QR route's database functions and changes the draft
// bill correctly. Times are relative to today so the test keeps working; names are unique per run.
const run = Date.now().toString(36);
const TZ = "America/El_Salvador"; // UTC−6 all year
const DAY_RATE = 10_000;

const localDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ms));
const today = localDate(Date.now());
const dayOffset = (n: number) => localDate(Date.parse(`${today}T12:00:00-06:00`) + n * 86_400_000);
const midnight = (date: string) => new Date(`${date}T00:00:00-06:00`).toISOString();

const policyConfig = {
  schemaVersion: 1,
  name: `Paros API ${run}`,
  rates: { day: DAY_RATE },
  cascade: false,
  rounding: "prorate",
  billableWeekdays: [0, 1, 2, 3, 4, 5, 6],
  minimum: { unit: "day", value: 0 },
  // Defaults otherwise: repair is credited, 4 h grace, customer confirmation required.
};

const cleanup: (() => PromiseLike<unknown>)[] = [];
let token = "";
afterAll(async () => {
  for (const step of cleanup.reverse()) await step();
});

describe("offline QR report → draft bill", () => {
  it("keeps the device time, and credits the downtime once the customer confirms", async () => {
    const owner = await signIn("owner@demo.test");
    const service = serviceClient();

    const { data: policyId } = await owner.rpc("save_policy", {
      p_org: ORG_A,
      p_policy: null as unknown as string,
      p_name: policyConfig.name,
      p_config: policyConfig,
    });
    const { data: machine } = await owner
      .from("machines")
      .insert({ org_id: ORG_A, name: `Bomba ${run}` })
      .select("id, qr_token")
      .single();
    const { data: contractId, error: contractError } = await owner.rpc("create_contract", {
      p_org: ORG_A,
      p: {
        customer: { name: `Cliente paros ${run}` },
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

    token = machine!.qr_token;
    const { data: holidays } = await owner.from("holidays").select("date").eq("org_id", ORG_A);
    const billable = (dates: string[]) => dates.filter((d) => !holidays!.some((h) => h.date === d)).length;
    const bill = async () => calculate((await loadBillingInput(owner, ORG_A, contractId!, dayOffset(-6), dayOffset(-1), TZ))!);
    const before = await bill();
    expect(before.subtotalCents).toBe(billable([-6, -5, -4, -3, -2, -1].map(dayOffset)) * DAY_RATE);

    // Down three days ago and back up yesterday, both queued on a phone with no signal and
    // synced now. The second send of the first report (a lost response) changes nothing.
    const down = { id: randomUUID(), kind: "down", at: midnight(dayOffset(-3)), reason: "repair", notes: `Sin señal ${run}` };
    const up = { id: randomUUID(), kind: "up", at: midnight(dayOffset(-1)) };
    const report = (p: Record<string, string>) => service.rpc("qr_report", { p_token: machine!.qr_token, p_pin: STAFF_PIN, p_ip: "test", p });
    expect((await report(down)).data).toMatchObject({ ok: true, result: "opened" });
    expect((await report(down)).data).toMatchObject({ ok: true, result: "opened", duplicate: true });
    expect((await report(up)).data).toMatchObject({ ok: true, result: "closed" });

    const { data: events } = await owner
      .from("downtime_events")
      .select("id, started_at, ended_at, received_at, ended_received_at, source, contract_id, customer_status")
      .eq("machine_id", machine!.id);
    expect(events).toHaveLength(1);
    const e = events![0]!;
    expect(Date.parse(e.started_at)).toBe(Date.parse(down.at));
    expect(Date.parse(e.ended_at!)).toBe(Date.parse(up.at));
    expect(Date.parse(e.received_at) - Date.parse(e.started_at)).toBeGreaterThan(2 * 86_400_000);
    expect(Date.parse(e.ended_received_at!)).toBeGreaterThan(Date.parse(e.ended_at!));
    expect(e).toMatchObject({ source: "qr", contract_id: contractId, customer_status: "pending" });

    // Unconfirmed: no credit yet, and the bill says why.
    const pending = await bill();
    expect(pending.subtotalCents).toBe(before.subtotalCents);
    expect(pending.warnings.map((w) => w.code)).toContain("DOWNTIME_PENDING_CONFIRMATION");

    // Confirmed: the two days (minus any holiday, which wasn't billable anyway) come off.
    const { error: confirmError } = await owner.from("downtime_events").update({ customer_status: "confirmed" }).eq("id", e.id);
    expect(confirmError).toBeNull();
    const creditedDays = billable([dayOffset(-3), dayOffset(-2)]);
    const confirmed = await bill();
    const credit = confirmed.lines.find((l) => l.code === "downtime_credit");
    expect(credit?.amountCents ?? 0).toBe(-creditedDays * DAY_RATE);
    expect(confirmed.subtotalCents).toBe(before.subtotalCents - creditedDays * DAY_RATE);
  });

  it("refuses wrong PINs and is not callable without the service role", async () => {
    const staff = await signIn("staff@demo.test");
    const p = { id: randomUUID(), kind: "down", at: new Date().toISOString(), reason: "repair" };
    expect((await staff.rpc("qr_report", { p_token: token, p_pin: STAFF_PIN, p_ip: "test", p })).error?.code).toBe("42501");
    // On this run's machine and from its own address, so repeated runs can't lock anything else.
    const res = await serviceClient().rpc("qr_report", { p_token: token, p_pin: "0000", p_ip: `test-${run}`, p });
    expect(res.data).toEqual({ ok: false, error: "bad_pin" });
  });
});
