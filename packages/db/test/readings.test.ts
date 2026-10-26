import { calculate } from "@bitacora/billing";
import { dueForMachine } from "@bitacora/maintenance";
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { loadBillingInput, type Json } from "../src/index";
import { ORG_A, STAFF_PIN, serviceClient, signIn } from "./local";

// Phase 5 acceptance: an offline shift-start and shift-end (device time days before they
// reach the server) sync with a photo; the machine's hours to the next 250 h service are
// right; recording a service resets the counter; an hour-based draft bill uses the readings.
const run = Date.now().toString(36);
const TZ = "America/El_Salvador";
const HOUR_RATE = 2_500;

const localDate = (ms: number) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(new Date(ms));
const today = localDate(Date.now());
const dayOffset = (n: number) => localDate(Date.parse(`${today}T12:00:00-06:00`) + n * 86_400_000);
const at = (date: string, time: string) => new Date(`${date}T${time}:00-06:00`).toISOString();

const policyConfig = {
  schemaVersion: 1,
  name: `Horas API ${run}`,
  rates: { hour: HOUR_RATE },
  cascade: false,
  rounding: "prorate",
  minimum: { unit: "hour", value: 0 },
};

const cleanup: (() => PromiseLike<unknown>)[] = [];
afterAll(async () => {
  for (const step of cleanup.reverse()) await step();
});

describe("offline QR readings → maintenance and draft bill", () => {
  it("keeps the device time and photo, bills the day's hours, and resets at a service", async () => {
    const owner = await signIn("owner@demo.test");
    const service = serviceClient();

    const { data: policyId } = await owner.rpc("save_policy", {
      p_org: ORG_A,
      p_policy: null as unknown as string,
      p_name: policyConfig.name,
      p_config: policyConfig,
    });
    const { data: category } = await owner.from("machine_categories").insert({ org_id: ORG_A, name: `Cat ${run}` }).select("id").single();
    const { data: machine } = await owner
      .from("machines")
      .insert({ org_id: ORG_A, name: `Motor ${run}`, category_id: category!.id })
      .select("id, qr_token")
      .single();
    const { data: contractId, error: contractError } = await owner.rpc("create_contract", {
      p_org: ORG_A,
      p: {
        customer: { name: `Cliente lecturas ${run}` },
        policy_id: policyId,
        start_at: at(dayOffset(-2), "00:00"),
        sign: true,
        machines: [{ machine_id: machine!.id }],
      },
    });
    expect(contractError).toBeNull();
    cleanup.push(
      () => owner.rpc("close_contract", { p_contract: contractId!, p_end_at: new Date().toISOString() }),
      () => owner.from("machines").update({ status: "retired" }).eq("id", machine!.id),
    );

    const start = {
      id: randomUUID(),
      kind: "reading",
      reading_kind: "shift_start",
      hour_meter: 1000,
      at: at(dayOffset(-1), "07:00"),
    };
    const end = {
      id: randomUUID(),
      kind: "reading",
      reading_kind: "shift_end",
      hour_meter: 1008,
      at: at(dayOffset(-1), "17:00"),
    };
    const report = (p: Json) =>
      service.rpc("qr_report", { p_token: machine!.qr_token, p_pin: STAFF_PIN, p_ip: "test", p });

    const opened = await report(start);
    expect(opened.data).toMatchObject({ ok: true, result: "recorded" });
    const path = `${ORG_A}/${machine!.id}/${start.id}.jpg`;
    expect((await service.rpc("qr_attach_photo", { p_report: start.id, p_path: path })).error).toBeNull();
    expect((await report(start)).data).toMatchObject({ ok: true, result: "recorded", duplicate: true });
    expect((await report(end)).data).toMatchObject({ ok: true, result: "recorded" });

    const { data: rows } = await owner
      .from("usage_readings")
      .select("kind, read_at, received_at, hour_meter, photo_path, source, contract_id")
      .eq("machine_id", machine!.id)
      .order("read_at");
    expect(rows).toHaveLength(2);
    expect(rows![0]).toMatchObject({
      kind: "shift_start",
      photo_path: path,
      source: "qr",
      contract_id: contractId,
    });
    expect(Number(rows![0]!.hour_meter)).toBe(1000);
    expect(Date.parse(rows![0]!.read_at)).toBe(Date.parse(start.at));
    expect(Date.parse(rows![0]!.received_at) - Date.parse(rows![0]!.read_at)).toBeGreaterThan(12 * 3_600_000);
    expect(Number(rows![1]!.hour_meter)).toBe(1008);
    expect(rows![1]!.kind).toBe("shift_end");

    const bill = calculate((await loadBillingInput(owner, ORG_A, contractId!, dayOffset(-2), dayOffset(0), TZ))!);
    expect(bill.lines.find((l) => l.code === "usage")).toMatchObject({ quantity: 8, amountCents: 8 * HOUR_RATE });

    const { data: schedules } = await owner
      .from("maintenance_schedules")
      .select("id, name, interval_hours, due_soon_hours, category_id, machine_id, active")
      .eq("org_id", ORG_A);
    const { data: services } = await owner
      .from("maintenance_events")
      .select("machine_id, schedule_id, hour_meter, performed_at")
      .eq("machine_id", machine!.id);
    const due = dueForMachine(
      { id: machine!.id, categoryId: category!.id },
      (schedules ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        intervalHours: Number(s.interval_hours),
        dueSoonHours: Number(s.due_soon_hours),
        categoryId: s.category_id,
        machineId: s.machine_id,
        active: s.active,
      })),
      (services ?? []).map((s) => ({
        machineId: s.machine_id,
        scheduleId: s.schedule_id,
        hourMeter: Number(s.hour_meter),
        performedAt: Date.parse(s.performed_at),
      })),
      rows!.map((r) => ({ machineId: machine!.id, readAt: Date.parse(r.read_at), hourMeter: Number(r.hour_meter) })),
      Date.now(),
    );
    expect(due[0]).toMatchObject({ remaining: 242, status: "ok" }); // 1000 + 250 − 1008

    const { error: serviceError } = await owner.from("maintenance_events").insert({
      org_id: ORG_A,
      machine_id: machine!.id,
      schedule_id: due[0]!.scheduleId,
      performed_at: new Date().toISOString(),
      hour_meter: 1008,
      cost_cents: 4500,
      notes: `Servicio ${run}`,
    });
    expect(serviceError).toBeNull();

    const { data: after } = await owner
      .from("maintenance_events")
      .select("machine_id, schedule_id, hour_meter, performed_at")
      .eq("machine_id", machine!.id);
    const reset = dueForMachine(
      { id: machine!.id, categoryId: category!.id },
      (schedules ?? []).map((s) => ({
        id: s.id,
        name: s.name,
        intervalHours: Number(s.interval_hours),
        dueSoonHours: Number(s.due_soon_hours),
        categoryId: s.category_id,
        machineId: s.machine_id,
        active: s.active,
      })),
      (after ?? []).map((s) => ({
        machineId: s.machine_id,
        scheduleId: s.schedule_id,
        hourMeter: Number(s.hour_meter),
        performedAt: Date.parse(s.performed_at),
      })),
      rows!.map((r) => ({ machineId: machine!.id, readAt: Date.parse(r.read_at), hourMeter: Number(r.hour_meter) })),
      Date.now(),
    );
    expect(reset[0]).toMatchObject({ remaining: 250, nextDue: 1258 });
  });
});
