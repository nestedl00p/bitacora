import { describe, expect, it } from "vitest";
import { type DowntimeItem, type MachineState, type Prompt, type ReminderInput, names, planReminders, promptMatches } from "../src/lib/reminders/plan";

const TZ = "America/El_Salvador"; // UTC−6, no DST
const HOUR = 3_600_000;
/** An instant from a local wall-clock time. */
const local = (s: string) => Date.parse(`${s}-06:00`);
const iso = (ms: number) => new Date(ms).toISOString();

const NOW = local("2026-10-20T08:30:00");
const OWNER = "+50370009999";
const CUSTOMER = "+50370000001";

function input(overrides: Partial<ReminderInput> = {}): ReminderInput {
  return {
    org: { id: "org", name: "Alquileres Demo", timezone: TZ },
    now: NOW,
    ownerPhones: [OWNER],
    downtime: [],
    overdueRuns: [],
    endingContracts: [],
    closingDrafts: [],
    hourlyWithoutReadings: [],
    machines: [],
    flaggedReadings: 0,
    ...overrides,
  };
}

function event(overrides: Partial<DowntimeItem> = {}): DowntimeItem {
  return {
    id: "ev",
    machine: "Retro 3",
    customer: "Constructora El Roble",
    phone: CUSTOMER,
    startedAt: iso(NOW - 80 * HOUR),
    endedAt: iso(NOW - 60 * HOUR),
    reasonCode: "repair",
    status: "pending",
    noReply: { afterHours: 48, action: "remind" },
    prompts: [],
    ...overrides,
  };
}

function prompt(e: DowntimeItem, overrides: Partial<Prompt> & { sentHoursAgo?: number } = {}): Prompt {
  const { sentHoursAgo = 50, ...rest } = overrides;
  return {
    id: "p1",
    template: "downtime_closed",
    status: "sent",
    sentAt: iso(NOW - sentHoursAgo * HOUR),
    payload: {
      event_id: e.id,
      org: "Alquileres Demo",
      timezone: TZ,
      machine: e.machine,
      customer: e.customer ?? "",
      started_at: e.startedAt,
      ended_at: e.endedAt,
      reason_code: e.reasonCode,
    },
    ...rest,
  };
}

describe("downtime the customer hasn't answered", () => {
  it("waits for the reply window", () => {
    const e = event();
    const plan = planReminders(input({ downtime: [{ ...e, prompts: [prompt(e, { sentHoursAgo: 10 })] }] }));
    expect(plan).toEqual({ notifications: [], autoConfirm: [], digest: [] });
  });

  it("reminds the customer once the window passes, with the current facts", () => {
    const e = event();
    const plan = planReminders(input({ downtime: [{ ...e, prompts: [prompt(e)] }] }));
    expect(plan.notifications).toEqual([
      {
        template: "downtime_reminder",
        to: CUSTOMER,
        payload: expect.objectContaining({ event_id: "ev", started_at: e.startedAt, ended_at: e.endedAt, reason_code: "repair" }),
        related_id: "ev",
        dedupe_key: "downtime_reminder:p1",
      },
    ]);
    expect(plan.digest).toEqual([]);
  });

  it("tells the owner when the reminder goes unanswered too", () => {
    const e = event();
    const prompts = [prompt(e, { sentHoursAgo: 100 }), prompt(e, { id: "r1", template: "downtime_reminder", sentHoursAgo: 49 })];
    const plan = planReminders(input({ downtime: [{ ...e, prompts }] }));
    expect(plan.notifications.filter((n) => n.template !== "owner_digest")).toEqual([]);
    expect(plan.digest).toEqual(["1 paro sin confirmar por el cliente (Retro 3)"]);
  });

  it("confirms on silence when the policy says so", () => {
    const e = event({ noReply: { afterHours: 24, action: "auto_confirm" } });
    const plan = planReminders(input({ downtime: [{ ...e, prompts: [prompt(e, { sentHoursAgo: 30 })] }] }));
    expect(plan.autoConfirm).toEqual(["p1"]);
    expect(plan.notifications).toEqual([]);
  });

  it("doesn't count a prompt about facts that have since changed", () => {
    const e = event();
    const old = prompt(e, { sentHoursAgo: 100, payload: { ...prompt(e).payload, started_at: iso(NOW - 90 * HOUR) } });
    const fresh = prompt(e, { id: "p2", template: "downtime_corrected", status: "queued", sentAt: null });
    const plan = planReminders(input({ downtime: [{ ...e, prompts: [old, fresh] }] }));
    expect(plan).toEqual({ notifications: [], autoConfirm: [], digest: [] });
  });

  it("puts events nobody could ask about in the digest", () => {
    const plan = planReminders(input({ downtime: [event({ phone: null })] }));
    expect(plan.digest).toEqual(["1 paro sin confirmar por el cliente (Retro 3)"]);
  });

  it("an answer to the open prompt still counts after the close", () => {
    const e = event();
    expect(promptMatches({ ...prompt(e).payload, ended_at: null }, e)).toBe(true);
    expect(promptMatches(prompt(e).payload, { ...e, endedAt: iso(NOW) })).toBe(false);
    expect(promptMatches(prompt(e).payload, { ...e, reasonCode: "parts" })).toBe(false);
  });
});

describe("the owner's digest", () => {
  const machines: MachineState[] = [
    {
      id: "m1",
      name: "Retro 1",
      hourMeter: 4282,
      missing: null,
      dues: [{ scheduleId: "s1", name: "Servicio 250 h", nextDue: 4270, remaining: -12, status: "overdue" }],
    },
    {
      id: "m3",
      name: "Retro 3",
      hourMeter: 4252,
      missing: "missing_end",
      dues: [{ scheduleId: "s1", name: "Servicio 250 h", nextDue: 4270, remaining: 18, status: "due_soon" }],
    },
    { id: "m5", name: "Retro 5", hourMeter: 2000, missing: null, dues: [{ scheduleId: "s1", name: "Servicio 250 h", nextDue: 2100, remaining: 100, status: "ok" }] },
  ];

  it("lists everything that needs attention, once a day per owner", () => {
    const plan = planReminders(
      input({
        ownerPhones: [OWNER, "+50370008888"],
        downtime: [
          event({ id: "d1", machine: "Retro 1", status: "disputed" }),
          event({ id: "d2", machine: "Compactadora 1", endedAt: null, status: "confirmed", startedAt: iso(NOW - 4 * 24 * HOUR) }),
        ],
        machines,
        flaggedReadings: 2,
        closingDrafts: [{ id: "r", customer: "Ing. Martínez" }],
        hourlyWithoutReadings: [{ id: "c", customer: "Urbanizadora" }],
      }),
    );
    expect(plan.digest).toEqual([
      "1 paro en disputa (Retro 1)",
      "1 paro abierto hace más de 3 días (Compactadora 1)",
      "1 borrador de cobro por revisar antes del cierre (Ing. Martínez)",
      "1 contrato por horas sin lecturas este mes (Urbanizadora)",
      "sin lectura de fin de jornada: Retro 3",
      "2 lecturas de horómetro por revisar",
      "mantenimiento vencido: Retro 1 (Servicio 250 h, pasado por 12 h)",
      "mantenimiento próximo: Retro 3 (faltan 18 h)",
    ]);
    const digests = plan.notifications.filter((n) => n.template === "owner_digest");
    expect(digests.map((n) => [n.to, n.dedupe_key])).toEqual([
      [OWNER, `digest:2026-10-20:${OWNER}`],
      ["+50370008888", "digest:2026-10-20:+50370008888"],
    ]);
    expect(digests[0]!.payload).toMatchObject({ org: "Alquileres Demo", items: plan.digest });
  });

  it("a machine crossing its due-soon threshold shows up in the next digest", () => {
    const before = planReminders(input({ machines: [machines[2]!] }));
    expect(before.digest).toEqual([]);
    const after = planReminders(
      input({ machines: [{ ...machines[2]!, dues: [{ scheduleId: "s1", name: "Servicio 250 h", nextDue: 2100, remaining: 24.5, status: "due_soon" }] }] }),
    );
    expect(after.digest).toEqual(["mantenimiento próximo: Retro 5 (faltan 24.5 h)"]);
    expect(after.notifications.map((n) => n.template)).toEqual(["owner_digest"]);
  });

  it("adds the copilot's repeat breakdowns, which alone are reason enough to send it", () => {
    const plan = planReminders(input({ repeatBreakdowns: ["Retro 3 se detuvo por fallas 3 veces en 30 días"] }));
    expect(plan.digest).toEqual(["Retro 3 se detuvo por fallas 3 veces en 30 días"]);
    expect(plan.notifications.map((n) => n.template)).toEqual(["owner_digest"]);
  });

  it("alerts owners about overdue service right away, once per service cycle", () => {
    const plan = planReminders(input({ now: local("2026-10-20T15:00:00"), machines: [machines[0]!] }));
    expect(plan.notifications).toEqual([
      {
        template: "owner_alert",
        to: OWNER,
        payload: expect.objectContaining({ kind: "maintenance_overdue", machine_id: "m1", machine: "Retro 1", overdue_hours: 12, hour_meter: 4282 }),
        related_id: "m1",
        dedupe_key: `maintenance_overdue:m1:s1:4270:${OWNER}`,
      },
    ]);
  });

  it("is only sent in the morning, and nothing goes out at night", () => {
    const busy = input({ downtime: [event({ status: "disputed" })], machines: [machines[0]!] });
    expect(planReminders({ ...busy, now: local("2026-10-20T13:00:00") }).notifications.map((n) => n.template)).toEqual(["owner_alert"]);
    const night = planReminders({ ...busy, now: local("2026-10-20T22:00:00") });
    expect(night.notifications).toEqual([]);
    expect(night.digest.length).toBeGreaterThan(0);
  });

  it("still applies silence rules at night", () => {
    const e = event({ noReply: { afterHours: 24, action: "auto_confirm" } });
    const plan = planReminders(input({ now: local("2026-10-20T23:00:00"), downtime: [{ ...e, prompts: [prompt(e, { sentHoursAgo: 40 })] }] }));
    expect(plan.autoConfirm).toEqual(["p1"]);
  });
});

describe("customers", () => {
  it("reminds about an overdue payment on the first day and then weekly", () => {
    const run = {
      id: "run",
      customer: "Ing. Martínez",
      phone: "+50370000002",
      dueOn: "2026-10-12",
      outstandingCents: 47550,
      periodStart: "2026-09-01T06:00:00Z",
      periodEnd: "2026-10-01T06:00:00Z",
      reference: null,
    };
    const keys = (dueOn: string) =>
      planReminders(input({ overdueRuns: [{ ...run, dueOn }] })).notifications.filter((n) => n.template === "payment_overdue").map((n) => n.dedupe_key);
    expect(keys("2026-10-20")).toEqual([]); // due today
    expect(keys("2026-10-19")).toEqual(["payment_overdue:run:0"]);
    expect(keys("2026-10-13")).toEqual(["payment_overdue:run:0"]); // 7 days late
    expect(keys("2026-10-12")).toEqual(["payment_overdue:run:1"]); // 8 days late

    const plan = planReminders(input({ overdueRuns: [run, { ...run, id: "paid", outstandingCents: 0 }, { ...run, id: "r2", customer: "El Roble", phone: null, outstandingCents: 10000 }] }));
    expect(plan.digest).toEqual(["2 cobros vencidos por $575.50 (Ing. Martínez, El Roble)"]);
    expect(plan.notifications.filter((n) => n.template === "payment_overdue").map((n) => n.related_id)).toEqual(["run"]);
  });

  it("warns about a contract ending within three days", () => {
    const contract = { id: "c", customer: "Ing. Martínez", phone: "+50370000002", machines: ["Compactadora 1"] };
    const soon = planReminders(input({ endingContracts: [{ ...contract, endAt: iso(local("2026-10-23T00:00:00")) }] }));
    expect(soon.digest).toEqual(["el contrato de Ing. Martínez termina el 22 oct 2026"]);
    expect(soon.notifications.find((n) => n.template === "contract_ending")).toMatchObject({
      to: "+50370000002",
      dedupe_key: `contract_ending:c:${iso(local("2026-10-23T00:00:00"))}`,
      payload: { customer: "Ing. Martínez", machines: ["Compactadora 1"] },
    });
    expect(planReminders(input({ endingContracts: [{ ...contract, endAt: iso(NOW + 5 * 24 * HOUR) }] })).digest).toEqual([]);
  });
});

describe("names", () => {
  it("shortens long lists", () => {
    expect(names(["A", "B", "A"])).toBe("A, B");
    expect(names(["A", "B", "C", "D", "E"])).toBe("A, B, C y 2 más");
  });
});
