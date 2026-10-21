import { presetPolicy } from "@bitacora/billing";
import { describe, expect, it } from "vitest";
import {
  type AgentSpec,
  apiTool,
  collectionInput,
  compactHistory,
  customerAssistant,
  type CustomerAssistantData,
  fieldReporter,
  fieldReporterInput,
  type FieldReporterData,
  type FleetMachine,
  MAX_HISTORY_MESSAGES,
  ownerCopilot,
  planProblem,
  policySetup,
  priceCall,
  proposalMapping,
  repeatBreakdowns,
  resultFingerprint,
  reviewBatchRequest,
  samplePreview,
  type ToolContext,
  ToolError,
  transcriptText,
} from "../src/index";
import { MemoryHost, scriptedClient, textBlock } from "./fake";

const TZ = "America/El_Salvador";
const NOW = new Date("2026-10-21T16:20:00Z"); // miércoles 21 oct, 10:20 local

function ctxFor<D>(data: D, host = new MemoryHost()): ToolContext<D> & { host: MemoryHost } {
  return {
    data,
    timezone: TZ,
    now: NOW,
    host,
    draft: (d) => host.createDraft({ ...d, agent: "field_reporter", sessionId: null }),
  };
}

async function call<D>(spec: AgentSpec<D>, name: string, input: unknown, ctx: ToolContext<D>) {
  const t = spec.tools.find((x) => x.name === name)!;
  return t.run(t.input.parse(input), ctx);
}

const machine = (over: Partial<FleetMachine>): FleetMachine => ({
  id: "m3",
  name: "Retro 3",
  serial: "CAT416-0003",
  category: "Retroexcavadoras",
  status: "rented",
  customer: "Constructora El Roble",
  openDowntime: null,
  lastReading: { hourMeter: 4262.5, readAt: "2026-10-20T23:00:00Z", kind: "shift_end" },
  pending: [],
  ...over,
});

const field = (machines: FleetMachine[], photo: FieldReporterData["photo"] = null): FieldReporterData => ({ machines: async () => machines, photo });

describe("every agent's tools", () => {
  it("declare JSON schemas the API accepts", () => {
    for (const spec of [fieldReporter, customerAssistant, policySetup, ownerCopilot] as AgentSpec<unknown>[]) {
      for (const t of spec.tools) {
        const api = apiTool(t);
        expect(api.input_schema.type).toBe("object");
        expect(JSON.stringify(api.input_schema)).not.toContain("$schema");
      }
    }
  });
});

describe("field reporter", () => {
  it("drafts downtime in the org's local time, with the reason in Spanish", async () => {
    const ctx = ctxFor(field([machine({})]));
    const r = await call(fieldReporter, "report_downtime", { machine_id: "m3", started_at: "2026-10-21T07:00", ended_at: null, reason_code: "repair", notes: "No arranca" }, ctx);
    expect(r).toMatchObject({ ok: true, pending_owner_review: true });
    expect(ctx.host.drafts[0]).toMatchObject({
      kind: "downtime",
      relatedId: "m3",
      summary: "Retro 3 detenida desde el miércoles 21 oct, 07:00 (reparación): No arranca",
      payload: { action: "down", machine_id: "m3", started_at: "2026-10-21T13:00:00.000Z", ended_at: null, reason_code: "repair" },
    });
  });

  it("refuses times in the future, a week old, unknown machines and a second open stop", async () => {
    const ctx = ctxFor(field([machine({ openDowntime: { startedAt: "2026-10-21T13:00:00Z", reasonCode: "repair" } })]));
    const base = { machine_id: "m3", ended_at: null, reason_code: "repair", notes: "" };
    await expect(call(fieldReporter, "report_downtime", { ...base, started_at: "2026-10-21T15:00" }, ctx)).rejects.toThrow(/future/);
    await expect(call(fieldReporter, "report_downtime", { ...base, started_at: "2026-10-10T08:00" }, ctx)).rejects.toThrow(/7 days/);
    await expect(call(fieldReporter, "report_downtime", { ...base, machine_id: "x", started_at: "2026-10-21T08:00" }, ctx)).rejects.toThrow(ToolError);
    await expect(call(fieldReporter, "report_downtime", { ...base, started_at: "2026-10-21T08:00" }, ctx)).rejects.toThrow(/already has open downtime/);
    // A stop that already ended can still be recorded.
    await expect(
      call(fieldReporter, "report_downtime", { ...base, started_at: "2026-10-20T08:00", ended_at: "2026-10-20T11:00" }, ctx),
    ).resolves.toMatchObject({ ok: true });
  });

  it("closes open downtime, or the stop still waiting for the owner, but nothing else", async () => {
    const open = ctxFor(field([machine({ openDowntime: { startedAt: "2026-10-21T13:00:00Z", reasonCode: "repair" } })]));
    await call(fieldReporter, "report_machine_running", { machine_id: "m3", ended_at: "2026-10-21T10:00", notes: "" }, open);
    expect(open.host.drafts[0]!.payload).toEqual({ action: "up", machine_id: "m3", ended_at: "2026-10-21T16:00:00.000Z", notes: "" });

    const pending = ctxFor(field([machine({ pending: [{ kind: "downtime", action: "down", startedAt: "2026-10-21T13:00:00Z", summary: "…" }] })]));
    await expect(call(fieldReporter, "report_machine_running", { machine_id: "m3", ended_at: "2026-10-21T10:00", notes: "" }, pending)).resolves.toMatchObject({
      ok: true,
    });
    await expect(call(fieldReporter, "report_machine_running", { machine_id: "m3", ended_at: "2026-10-21T06:00", notes: "" }, pending)).rejects.toThrow(/before/);

    const none = ctxFor(field([machine({})]));
    await expect(call(fieldReporter, "report_machine_running", { machine_id: "m3", ended_at: "2026-10-21T10:00", notes: "" }, none)).rejects.toThrow(/no open downtime/);
  });

  it("attaches the photo and its check to a reading, and says when they disagree", async () => {
    const photo = { path: "org/m3/wa.jpg", model: "claude-haiku-5-5", reading: { hourMeter: 4275, confidence: "high" as const, warningLights: [], fuelLevelPct: null, notes: "" } };
    const ctx = ctxFor(field([machine({})], photo));
    const r = await call(fieldReporter, "record_hour_meter", { machine_id: "m3", kind: "shift_start", hour_meter: 4270.04, read_at: "2026-10-21T07:05", notes: "" }, ctx);
    expect(r).toMatchObject({ warnings: ["the photo shows 4275"] });
    expect(ctx.host.drafts[0]).toMatchObject({
      kind: "reading",
      summary: "Retro 3: horómetro 4270 h (inicio de jornada, miércoles 21 oct, 07:05); la foto muestra 4275 h",
      payload: { hour_meter: 4270, photo_path: "org/m3/wa.jpg", photo_check: { verification: "mismatch", typed: 4270, model: "claude-haiku-5-5" } },
    });
  });

  it("builds the message with the time, sender and photo reading", () => {
    const text = fieldReporterInput({
      now: NOW,
      timezone: TZ,
      org: "Alquileres Demo",
      sender: "Mario",
      text: "inicio",
      photo: { path: "p", model: null, reading: { hourMeter: 4520.5, confidence: "high", warningLights: ["temperatura"], fuelLevelPct: null, notes: "" } },
    });
    expect(text).toBe(
      [
        "[Ahora: 2026-10-21T10:20 (miércoles 21 oct, 10:20), zona America/El_Salvador]",
        "Empresa: Alquileres Demo",
        "De: Mario",
        "Foto del tablero: horómetro 4520.5 h (confianza alta); luces encendidas: temperatura",
        "Mensaje: inicio",
      ].join("\n"),
    );
  });
});

describe("customer assistant", () => {
  const data: CustomerAssistantData = {
    contracts: async () => [
      {
        id: "c1",
        reference: null,
        status: "active",
        startAt: "2026-10-05T14:00:00Z",
        endAt: null,
        machines: [{ name: "Retro 3", onRentAt: "2026-10-05T14:00:00Z", offRentAt: null }],
        billedCents: 91530,
        paidCents: 50000,
        balanceCents: 41530,
      },
    ],
    bills: async () => [
      {
        number: 1,
        contractId: "c1",
        periodStart: "2026-10-05T06:00:00Z",
        periodEnd: "2026-10-12T06:00:00Z",
        totalCents: 91530,
        outstandingCents: 41530,
        dueOn: "2026-10-16",
        status: "issued",
        lines: [{ explanation: "Alquiler Retro 3 (5–10 oct): 1 semana × $750.00/semana", amountCents: 75000 }],
      },
    ],
    downtime: async () => [],
  };

  it("answers in dollars and local dates, never with internal ids", async () => {
    const ctx = ctxFor(data);
    const account = await call(customerAssistant, "get_account", {}, ctx);
    expect(account).toMatchObject({ total_balance: "$415.30", contracts: [{ contract: "Retro 3", start: "2026-10-05", balance: "$415.30" }] });
    expect(JSON.stringify(account)).not.toContain('"c1"');
    const bills = await call(customerAssistant, "list_bills", { limit: 3 }, ctx);
    expect(bills).toEqual([
      {
        number: 1,
        contract: "Retro 3",
        period: "2026-10-05 a 2026-10-11",
        status: "emitido",
        total: "$915.30",
        still_owed: "$415.30",
        due_on: "2026-10-16",
        overdue: true,
        lines: ["Alquiler Retro 3 (5–10 oct): 1 semana × $750.00/semana → $750.00"],
      },
    ]);
  });

  it("hands off to the owner as a draft", async () => {
    const ctx = ctxFor(data);
    await call(customerAssistant, "handoff_to_owner", { question: "Quiere extender una semana", reason: "extension" }, ctx);
    expect(ctx.host.drafts[0]).toMatchObject({ kind: "handoff", summary: "Quiere extender una semana", payload: { reason: "extension" } });
  });
});

describe("policy setup", () => {
  it("previews a policy on a sample rental and proposes it as a draft", async () => {
    const config = presetPolicy("mejor_tarifa");
    expect(samplePreview(config, TZ, NOW, 7).totalCents).toBeGreaterThan(0);
    const ctx = ctxFor({});
    const r = (await call(policySetup, "propose_policy", { config, explanation: "Día, semana y mes con tope.", assumptions: ["IVA 13 % aparte"] }, ctx)) as {
      preview: { total: string };
    };
    expect(r.preview.total).toMatch(/^\$/);
    expect(ctx.host.drafts[0]).toMatchObject({ kind: "policy", summary: "Política propuesta: Mejor tarifa", payload: { assumptions: ["IVA 13 % aparte"] } });
  });

  it("rejects configs the engine's schema rejects", () => {
    const t = policySetup.tools.find((x) => x.name === "preview_policy")!;
    expect(t.input.safeParse({ config: { name: "x", rates: {}, schemaVersion: 1 } }).success).toBe(false);
  });
});

describe("collections", () => {
  const input = {
    org: "Alquileres Demo",
    customer: "Constructora El Roble",
    today: "2026-10-21",
    overdue: [{ number: 1, dueOn: "2026-10-16", outstandingCents: 41530, period: "5–11 oct" }],
    history: { issuedRuns: 1, paidOnTime: 0, averageDaysLate: null, lastPaymentOn: "2026-10-14" },
    limits: { maxInstallments: 3, maxDays: 60 },
  };
  const plan = (installments: { dueOn: string; amountCents: number }[]) => ({ installments, rationale: "" });

  it("accepts only plans within the owner's limits that add up to the balance", () => {
    expect(planProblem(plan([{ dueOn: "2026-10-25", amountCents: 20765 }, { dueOn: "2026-11-10", amountCents: 20765 }]), input)).toBeNull();
    expect(planProblem(plan([{ dueOn: "2026-10-25", amountCents: 20000 }, { dueOn: "2026-11-10", amountCents: 20000 }]), input)).toMatch(/suman/);
    expect(planProblem(plan([{ dueOn: "2026-10-25", amountCents: 41530 }]), input)).toMatch(/cuotas/);
    expect(planProblem(plan([{ dueOn: "2026-10-25", amountCents: 20765 }, { dueOn: "2027-01-10", amountCents: 20765 }]), input)).toMatch(/60 días/);
    expect(planProblem(plan([{ dueOn: "2026-10-20", amountCents: 20765 }, { dueOn: "2026-11-10", amountCents: 20765 }]), input)).toMatch(/antes de hoy/);
    expect(planProblem(plan([{ dueOn: "2026-10-25", amountCents: 20765 }, { dueOn: "2026-11-10", amountCents: 20765 }]), { ...input, limits: { maxInstallments: 0, maxDays: 60 } })).toMatch(
      /desactivados/,
    );
  });

  it("tells the model the total in cents and when plans are off", () => {
    expect(collectionInput(input)).toContain("Saldo vencido total: $415.30 (41530 centavos)");
    expect(collectionInput({ ...input, limits: { maxInstallments: 1, maxDays: 30 } })).toContain("(no ofrecer planes)");
  });
});

describe("owner copilot", () => {
  it("finds machines that keep breaking down", () => {
    const now = Date.parse("2026-10-21T12:00:00Z");
    const e = (machine: string, day: number, reasonCode = "repair") => ({ machine, startedAt: `2026-10-${String(day).padStart(2, "0")}T12:00:00Z`, reasonCode });
    expect(repeatBreakdowns([e("Retro 3", 2), e("Retro 3", 10, "parts"), e("Retro 3", 20), e("Retro 1", 5), e("Retro 1", 6), e("Retro 1", 7, "weather")], now)).toEqual([
      "Retro 3 se detuvo por fallas 3 veces en 30 días",
    ]);
    expect(repeatBreakdowns([e("Retro 3", 2), e("Retro 3", 10), e("Retro 3", 20)], now, { days: 10 })).toEqual([]);
  });

  it("totals downtime hours by machine and reason, clipped to the range", async () => {
    const ctx = ctxFor({
      machines: async () => [],
      downtime: async () => [
        { machineId: "m3", machine: "Retro 3", customer: null, startedAt: "2026-10-12T15:30:00Z", endedAt: "2026-10-14T22:00:00Z", reasonCode: "repair", customerStatus: "confirmed" },
        { machineId: "m1", machine: "Retro 1", customer: null, startedAt: "2026-10-13T13:00:00Z", endedAt: null, reasonCode: "parts", customerStatus: "pending" },
      ],
      machineLog: async () => ({ readings: [], services: [] }),
      contracts: async () => [],
      payments: async () => [],
    });
    const r = (await call(ownerCopilot, "downtime_report", { from: "2026-10-13", to: "2026-10-13", machine_id: null }, ctx)) as {
      hours_by_machine: Record<string, number>;
      hours_by_reason: Record<string, number>;
    };
    expect(r.hours_by_machine).toEqual({ "Retro 3": 24, "Retro 1": 17 });
    expect(r.hours_by_reason).toEqual({ reparación: 24, "espera de repuestos": 17 });
  });
});

describe("excel import", () => {
  it("keeps only valid, unique columns from the proposal", () => {
    const fields = [
      { key: "customer", label: "Cliente", required: true },
      { key: "machine", label: "Máquina", required: true },
      { key: "start", label: "Inicio", required: true },
    ];
    const mapping = proposalMapping(
      {
        mapping: [
          { field: "customer", column: 0 },
          { field: "machine", column: 0 },
          { field: "start", column: 9 },
          { field: "bogus", column: 1 },
        ],
        dateOrder: "dmy",
        layout: "one_row_per_rental",
        flaggedRows: [],
        notes: "",
      },
      fields,
      3,
    );
    expect(mapping).toEqual({ customer: 0, machine: null, start: null });
  });
});

describe("billing reviewer", () => {
  it("fingerprints results stably and builds a batch request with an inline schema", () => {
    expect(resultFingerprint({ a: 1 })).toBe(resultFingerprint({ a: 1 }));
    expect(resultFingerprint({ a: 1 })).not.toBe(resultFingerprint({ a: 2 }));
    const req = reviewBatchRequest("r1", {
      customer: "El Roble",
      timezone: TZ,
      policyName: "Mejor tarifa",
      hourly: false,
      result: samplePreview(presetPolicy("mejor_tarifa"), TZ, NOW, 7),
      previous: [],
      unsettledDowntime: [],
      readingsInPeriod: 0,
    });
    expect(req.params.output_config.format.type).toBe("json_schema");
    expect(JSON.parse(JSON.stringify(req)).params.messages[0].content).toContain("Cliente: El Roble");
  });
});

describe("pricing", () => {
  it("prices calls in micro-dollars and counts cache reads at a tenth", () => {
    const p = priceCall("claude-haiku-5-5", { input_tokens: 3000, output_tokens: 200, cache_read_input_tokens: 10_000, cache_creation_input_tokens: 0 });
    expect(p.costMicrousd).toBe(Math.ceil(3000 * 0.1 + 10_000 * 0.01 + 200 * 0.5));
    expect(p.countedTokens).toBe(3000 + 200 + 1000);
    expect(priceCall("claude-sonnet-5-5", { input_tokens: 1000, output_tokens: 100 }, { batch: true }).costMicrousd).toBe(1500);
    expect(priceCall("claude-mystery", { input_tokens: 1000, output_tokens: 0 }).costMicrousd).toBe(4000);
  });
});

describe("history", () => {
  it("summarizes a long thread into a preamble and leaves short ones alone", async () => {
    const turn = (i: number) => ({ role: (i % 2 ? "assistant" : "user") as "user" | "assistant", content: `mensaje ${i}` });
    const short = Array.from({ length: 4 }, (_, i) => turn(i));
    const { client } = scriptedClient([{ content: [textBlock('{"summary":"Mario reportó la Retro 3 detenida."}')] }]);
    const host = new MemoryHost();
    expect(await compactHistory({ client, host, agent: "field_reporter", history: short, sessionId: null })).toEqual({ history: short, preamble: null });
    const long = Array.from({ length: MAX_HISTORY_MESSAGES + 2 }, (_, i) => turn(i));
    expect(await compactHistory({ client, host, agent: "field_reporter", history: long, sessionId: null })).toEqual({
      history: [],
      preamble: "Resumen de la conversación anterior: Mario reportó la Retro 3 detenida.",
    });
    expect(transcriptText(short)).toBe("Persona: mensaje 0\nAsistente: mensaje 1\nPersona: mensaje 2\nAsistente: mensaje 3");
  });
});
