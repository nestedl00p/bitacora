import { describe, expect, it } from "vitest";
import { type Cell, guessMapping, type Mapping, parseDateCell, planImport } from "../src/lib/import/schedule";

const TZ = "America/El_Salvador";
const options = { dateOrder: "dmy" as const, timezone: TZ, now: "2026-10-15T18:00:00Z" };

describe("guessMapping", () => {
  it("recognizes Spanish headers with accents, case and extra words", () => {
    const m = guessMapping(["No. Contrato", "CLIENTE", "Teléfono", "Máquina", "Serie", "Fecha inicio alquiler", "Fecha Fin", "Tarifa diaria", "Observaciones"]);
    expect(m).toMatchObject({
      reference: 0,
      customer: 1,
      customerPhone: 2,
      machine: 3,
      serial: 4,
      start: 5,
      end: 6,
      rateDay: 7,
      notes: 8,
      rateWeek: null,
      category: null,
    });
  });

  it("never maps one column to two fields", () => {
    const m = guessMapping(["Cliente", "Equipo", "Desde", "Hasta"]);
    const used = Object.values(m).filter((v) => v !== null);
    expect(new Set(used).size).toBe(used.length);
    expect(m).toMatchObject({ customer: 0, machine: 1, start: 2, end: 3 });
  });
});

describe("parseDateCell", () => {
  it.each<[Cell, "dmy" | "mdy", unknown]>([
    ["12/10/2026", "dmy", { date: "2026-10-12", time: null }],
    ["12/10/2026", "mdy", { date: "2026-12-10", time: null }],
    ["5-1-26", "dmy", { date: "2026-01-05", time: null }],
    ["2026-10-12", "dmy", { date: "2026-10-12", time: null }],
    ["2026-10-12T08:30", "dmy", { date: "2026-10-12", time: "08:30" }],
    ["12/10/2026 2:15 p.m.", "dmy", { date: "2026-10-12", time: "14:15" }],
    ["12 oct 2026", "dmy", { date: "2026-10-12", time: null }],
    ["3 de agosto de 2026", "dmy", { date: "2026-08-03", time: null }],
    [46307, "dmy", { date: "2026-10-12", time: null }],
    [46307.375, "dmy", { date: "2026-10-12", time: "09:00" }],
    ["", "dmy", null],
    [null, "dmy", null],
    ["31/02/2026", "dmy", undefined],
    ["pronto", "dmy", undefined],
    [42, "dmy", undefined],
  ])("%s (%s)", (cell, order, expected) => {
    expect(parseDateCell(cell, order)).toEqual(expected);
  });
});

const HEADERS = ["Contrato", "Cliente", "Teléfono", "Máquina", "Categoría", "Inicio", "Fin", "Tarifa día", "Tarifa semana"];
const mapping = guessMapping(HEADERS);

describe("planImport", () => {
  it("groups rows into contracts by contract number and builds the payload", () => {
    const rows: Cell[][] = [
      ["C-1", "Constructora El Roble", "7000-0001", "Retro 3", "Retroexcavadoras", "05/10/2026", "", "$150", "750"],
      ["C-1", "constructora el roble", "", "Compactadora 1", "Compactadoras", "12/10/2026", "24/10/2026", "90", ""],
      ["C-2", "Ing. Martínez", "", "Retro 5", "Retroexcavadoras", "01/09/2026", "30/09/2026", "", ""],
    ];
    const plan = planImport(rows, mapping, options);
    expect(plan.rows.map((r) => [r.rowNumber, r.contract, r.issues])).toEqual([
      [2, 0, []],
      [3, 0, []],
      [4, 1, []],
    ]);
    expect(plan.payload.customers).toEqual([
      { name: "Constructora El Roble", phone_whatsapp: "+50370000001" },
      { name: "Ing. Martínez" },
    ]);
    expect(plan.payload.machines).toEqual([
      { name: "Retro 3", category: "Retroexcavadoras" },
      { name: "Compactadora 1", category: "Compactadoras" },
      { name: "Retro 5", category: "Retroexcavadoras" },
    ]);
    expect(plan.payload.contracts).toEqual([
      {
        customer: "Constructora El Roble",
        reference: "C-1",
        start_at: "2026-10-05T06:00:00.000Z",
        end_at: null,
        status: "active",
        machines: [
          { machine: "Retro 3", on_rent_at: "2026-10-05T06:00:00.000Z", off_rent_at: null, rate_overrides: { day: 15000, week: 75000 } },
          // An end date without a time includes the whole day: off rent at midnight after Oct 24.
          { machine: "Compactadora 1", on_rent_at: "2026-10-12T06:00:00.000Z", off_rent_at: "2026-10-25T06:00:00.000Z", rate_overrides: { day: 9000 } },
        ],
      },
      {
        customer: "Ing. Martínez",
        reference: "C-2",
        start_at: "2026-09-01T06:00:00.000Z",
        end_at: "2026-10-01T06:00:00.000Z",
        status: "closed",
        machines: [{ machine: "Retro 5", on_rent_at: "2026-09-01T06:00:00.000Z", off_rent_at: "2026-10-01T06:00:00.000Z" }],
      },
    ]);
  });

  it("without contract numbers, groups by customer and start date", () => {
    const m: Mapping = { ...mapping, reference: null };
    const rows: Cell[][] = [
      [null, "A", null, "M1", null, "01/10/2026", null, null, null],
      [null, "a", null, "M2", null, "01/10/2026", null, null, null],
      [null, "A", null, "M3", null, "02/10/2026", null, null, null],
    ];
    expect(planImport(rows, m, options).rows.map((r) => r.contract)).toEqual([0, 0, 1]);
  });

  it("flags bad rows and keeps the good ones", () => {
    const rows: Cell[][] = [
      ["C-1", "", "", "Retro 3", "", "05/10/2026", "", "", ""],
      ["C-2", "B", "", "", "", "pronto", "", "", ""],
      ["C-3", "B", "123", "Retro 3", "", "10/10/2026", "01/10/2026", "abc", ""],
      ["C-4", "B", "123", "Retro 4", "", "10/10/2026", "", "", ""],
      [null, null, null, null, null, null, null, null, null],
    ];
    const plan = planImport(rows, mapping, options);
    expect(plan.rows.map((r) => [r.rowNumber, r.issues.map((i) => `${i.level}:${i.code}`)])).toEqual([
      [2, ["error:missing_customer"]],
      [3, ["error:missing_machine", "error:bad_start"]],
      [4, ["error:end_before_start", "error:bad_rate", "warning:bad_phone"]],
      [5, ["warning:bad_phone"]],
    ]);
    expect(plan.payload.contracts.map((c) => c.reference)).toEqual(["C-4"]);
    expect(plan.payload.customers).toEqual([{ name: "B" }]);
  });

  it("refuses the same machine on overlapping rows", () => {
    const rows: Cell[][] = [
      ["C-1", "A", "", "Retro 3", "", "01/10/2026", "10/10/2026", "", ""],
      ["C-2", "B", "", "retro 3", "", "10/10/2026", "", "", ""],
      ["C-3", "B", "", "Retro 3", "", "11/10/2026", "", "", ""],
    ];
    const plan = planImport(rows, mapping, options);
    // C-1 runs through the whole of Oct 10, so C-2 clashes; C-3 then follows C-1 cleanly.
    expect(plan.rows.map((r) => r.issues.map((i) => `${i.code}:${i.detail ?? ""}`))).toEqual([[], ["machine_overlap:2"], []]);
  });

  it("refuses a contract number reused for another customer", () => {
    const rows: Cell[][] = [
      ["C-1", "A", "", "M1", "", "01/10/2026", "", "", ""],
      ["C-1", "B", "", "M2", "", "01/10/2026", "", "", ""],
    ];
    expect(planImport(rows, mapping, options).rows[1]!.issues).toEqual([{ code: "customer_mismatch", detail: "A", level: "error" }]);
  });
});
