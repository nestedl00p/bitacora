import { type BillingResult, calculate, localPeriod, presetPolicy } from "@bitacora/billing";
import Papa from "papaparse";
import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { linesCsv, type RunExportRow, runsCsv } from "../src/lib/billing/export";
import { runPdf } from "../src/lib/billing/pdf";
import {
  billingTerms,
  cadenceBucket,
  contractDates,
  defaultPeriod,
  dueOn,
  nextPeriod,
  periodsUntil,
  runDates,
  runState,
  sameResult,
} from "../src/lib/billing/period";
import { dbErrorKey } from "../src/lib/db-errors";

const TZ = "America/El_Salvador";

const result: BillingResult = calculate({
  contractId: "c1",
  policy: presetPolicy("mejor_tarifa", { day: 15_000, week: 75_000, month: 240_000 }),
  machines: [{ machineId: "m1", name: "Retro 3", onRentAt: "2026-10-05T08:00:00-06:00", offRentAt: null }],
  downtime: [
    { id: "d1", machineId: "m1", startedAt: "2026-10-12T09:30:00-06:00", endedAt: "2026-10-14T16:00:00-06:00", reasonCode: "repair", customerStatus: "confirmed" },
  ],
  extras: [{ id: "x1", code: "delivery", label: "Entrega en obra", unit: "flat", unitPriceCents: 6000, at: "2026-10-05T08:00:00-06:00" }],
  adjustments: [{ id: "a1", amountCents: -5000, reason: "Cortesía, entrega tarde" }],
  period: localPeriod("2026-10-01", "2026-10-31", TZ),
  timezone: TZ,
});

describe("run periods", () => {
  it("turns a stored half-open period back into inclusive local dates", () => {
    const p = localPeriod("2026-10-01", "2026-10-31", TZ);
    expect(runDates(p.start, p.end, TZ)).toEqual({ from: "2026-10-01", to: "2026-10-31" });
  });

  it("treats a contract ending at midnight as ending the day before", () => {
    expect(contractDates("2026-10-12T13:00:00Z", "2026-10-25T06:00:00Z", TZ)).toEqual({ first: "2026-10-12", last: "2026-10-24" });
    expect(contractDates("2026-10-12T13:00:00Z", "2026-10-24T23:00:00Z", TZ)).toEqual({ first: "2026-10-12", last: "2026-10-24" });
    expect(contractDates("2026-10-12T13:00:00Z", null, TZ).last).toBeNull();
  });

  it("defaults the draft bill to the month around today, within the contract", () => {
    const start = "2026-10-12T13:00:00Z";
    expect(defaultPeriod(start, null, TZ, "2026-11-15")).toEqual({ from: "2026-11-01", to: "2026-11-30" });
    expect(defaultPeriod(start, null, TZ, "2026-09-01")).toEqual({ from: "2026-10-12", to: "2026-10-31" });
    expect(defaultPeriod(start, "2026-10-25T06:00:00Z", TZ, "2027-01-10")).toEqual({ from: "2026-10-12", to: "2026-10-24" });
  });

  it("is due the contract's terms after issuing", () => {
    expect(dueOn("2026-10-28", 7)).toBe("2026-11-04");
    expect(dueOn("2026-10-28", 0)).toBe("2026-10-28");
    expect(dueOn("2026-12-20", 30)).toBe("2027-01-19");
  });
});

describe("billing cadence", () => {
  it("uses the contract's own cadence and terms, else the org's", () => {
    const org = { billing_cadence: "monthly" as const, payment_terms_days: 7 };
    expect(billingTerms(org, { billing_cadence: null, payment_terms_days: null })).toEqual({ cadence: "monthly", termsDays: 7 });
    expect(billingTerms(org, { billing_cadence: "weekly", payment_terms_days: 0 })).toEqual({ cadence: "weekly", termsDays: 0 });
    expect(billingTerms(org, { billing_cadence: null, payment_terms_days: 30 })).toEqual({ cadence: "monthly", termsDays: 30 });
  });

  it.each([
    ["monthly", "2026-02-10", "2026-02-01", "2026-02-28"],
    ["semimonthly", "2026-10-15", "2026-10-01", "2026-10-15"],
    ["semimonthly", "2026-10-16", "2026-10-16", "2026-10-31"],
    ["weekly", "2026-10-05", "2026-10-05", "2026-10-11"], // Monday
    ["weekly", "2026-10-11", "2026-10-05", "2026-10-11"], // Sunday
    ["weekly", "2026-12-30", "2026-12-28", "2027-01-03"],
  ] as const)("%s period around %s is %s – %s", (cadence, date, from, to) => {
    expect(cadenceBucket(cadence, date)).toEqual({ from, to });
  });

  // Contract from Wed Oct 7 08:00 through Sun Nov 8 (off rent at midnight after it).
  const start = "2026-10-07T14:00:00Z";
  const end = "2026-11-09T06:00:00Z";

  it("starts after what's already billed and stops at the cadence's period end", () => {
    expect(nextPeriod("monthly", start, end, TZ, null)).toEqual({ from: "2026-10-07", to: "2026-10-31" });
    expect(nextPeriod("monthly", start, end, TZ, "2026-10-31")).toEqual({ from: "2026-11-01", to: "2026-11-08" });
    expect(nextPeriod("monthly", start, end, TZ, "2026-11-08")).toBeNull();
    expect(nextPeriod("weekly", start, end, TZ, null)).toEqual({ from: "2026-10-07", to: "2026-10-11" });
    expect(nextPeriod("semimonthly", start, end, TZ, "2026-10-12")).toEqual({ from: "2026-10-13", to: "2026-10-15" });
    expect(nextPeriod("contract_end", start, end, TZ, null)).toEqual({ from: "2026-10-07", to: "2026-11-08" });
    expect(nextPeriod("contract_end", start, null, TZ, null)).toBeNull();
  });

  it("catches up every unbilled period that has started", () => {
    expect(periodsUntil("weekly", start, end, TZ, null, "2026-10-20")).toEqual([
      { from: "2026-10-07", to: "2026-10-11" },
      { from: "2026-10-12", to: "2026-10-18" },
      { from: "2026-10-19", to: "2026-10-25" },
    ]);
    expect(periodsUntil("semimonthly", start, end, TZ, "2026-10-15", "2026-12-31")).toEqual([
      { from: "2026-10-16", to: "2026-10-31" },
      { from: "2026-11-01", to: "2026-11-08" },
    ]);
    expect(periodsUntil("monthly", start, null, TZ, null, "2026-10-06")).toEqual([]);
    expect(periodsUntil("monthly", start, null, TZ, null, "2027-12-31", 3)).toHaveLength(3);
  });
});

describe("runState", () => {
  it.each([
    ["draft", 1000, null, "draft"],
    ["void", 1000, "2026-10-01", "void"],
    ["issued", 0, "2026-10-01", "paid"],
    ["issued", -50, "2026-10-01", "paid"],
    ["issued", 1000, "2026-10-17", "overdue"],
    ["issued", 1000, "2026-10-18", "pending"],
  ] as const)("%s owing %s due %s → %s", (status, owed, due, state) => {
    expect(runState(status, owed, due, "2026-10-18")).toBe(state);
  });
});

describe("sameResult", () => {
  it("sees a recalculation with the same data as unchanged, and a new line as a change", () => {
    const copy = JSON.parse(JSON.stringify(result)) as BillingResult;
    expect(sameResult(result, copy)).toBe(true);
    // jsonb hands objects back with their keys reordered.
    const reordered = JSON.parse(JSON.stringify(result, (_, v) => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
    expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(result));
    expect(sameResult(result, reordered)).toBe(true);
    copy.lines[0]!.amountCents += 1;
    expect(sameResult(result, copy)).toBe(false);
    expect(sameResult(result, { ...result, warnings: [{ code: "DOWNTIME_OPEN", message_es: "x", message_en: "x" }] })).toBe(false);
  });
});

const row = (over: Partial<RunExportRow> = {}): RunExportRow => ({
  number: 12,
  status: "issued",
  customer: "Constructora El Roble, S.A.",
  taxId: "0614-010190-101-1",
  contractRef: "C-7",
  from: "2026-10-01",
  to: "2026-10-31",
  issuedOn: "2026-11-01",
  dueOn: "2026-11-08",
  result,
  paidCents: 50_000,
  outstandingCents: result.totalCents - 50_000,
  voidReason: null,
  machineNames: { m1: "Retro 3" },
  ...over,
});

describe("CSV export", () => {
  it("writes one row per run with plain decimal amounts", () => {
    const csv = runsCsv([row(), row({ number: 13, status: "void", voidReason: "Periodo mal calculado" })]);
    expect(csv.startsWith("﻿")).toBe(true);
    const parsed = Papa.parse<Record<string, string>>(csv.slice(1), { header: true, skipEmptyLines: true });
    expect(parsed.data).toHaveLength(2);
    const first = parsed.data[0]!;
    expect(first).toMatchObject({ Número: "12", Estado: "Emitido", Cliente: "Constructora El Roble, S.A.", Pagado: "500.00" });
    expect(Number(first.Total)).toBeCloseTo(result.totalCents / 100, 2);
    expect(Number(first.Subtotal) + Number(first.IVA)).toBeCloseTo(Number(first.Total), 2);
    expect(parsed.data[1]).toMatchObject({ Estado: "Anulado", Pagado: "", Saldo: "", "Motivo de anulación": "Periodo mal calculado" });
  });

  it("writes one row per bill line, naming the machine", () => {
    const parsed = Papa.parse<Record<string, string>>(linesCsv([row()]).slice(1), { header: true, skipEmptyLines: true });
    expect(parsed.data).toHaveLength(result.lines.length);
    expect(parsed.data.map((l) => Number(l.Importe)).reduce((a, b) => a + b, 0)).toBeCloseTo(result.subtotalCents / 100, 2);
    expect(parsed.data.find((l) => l.Tipo === "rental")?.Máquina).toBe("Retro 3");
    expect(parsed.data.find((l) => l.Tipo === "adjustment")).toMatchObject({ Descripción: "Ajuste: Cortesía, entrega tarde", Importe: "-50.00" });
  });
});

describe("PDF summary", () => {
  it("renders an issued run with payments, and a long bill over several pages", async () => {
    const doc = {
      orgName: "Alquileres Demo",
      status: "issued" as const,
      number: 12,
      customer: "Constructora El Roble",
      taxId: "0614-010190-101-1",
      contractRef: "C-7",
      period: "1 oct 2026 – 31 oct 2026",
      issuedOn: "1 nov 2026",
      dueOn: "8 nov 2026",
      result,
      taxLabel: "IVA 13%",
      payments: [{ date: "3 nov 2026", method: "Transferencia", reference: "BA 4471", amountCents: 50_000 }],
      paidCents: 50_000,
      outstandingCents: result.totalCents - 50_000,
      voidReason: null,
    };
    const pdf = await PDFDocument.load(await runPdf(doc));
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe("RESUMEN DE COBRO N.º 12 · Constructora El Roble");

    const many = { ...result, lines: Array.from({ length: 80 }, () => result.lines[0]!) };
    const long = await PDFDocument.load(await runPdf({ ...doc, status: "void", voidReason: "Periodo mal calculado → se repite", result: many }));
    expect(long.getPageCount()).toBeGreaterThan(1);
  });
});

describe("billing errors", () => {
  it.each([
    [{ code: "P0001", hint: "run_not_draft", message: "x" }, "runNotDraft"],
    [{ code: "P0001", hint: "payment_run", message: "x" }, "paymentRun"],
    [{ code: "P0001", hint: "contract_unsigned", message: "x" }, "contractUnsigned"],
    [{ code: "23P01", message: 'conflicting key value violates exclusion constraint "billing_runs_no_overlap"' }, "runOverlap"],
  ])("%o → %s", (error, key) => {
    expect(dbErrorKey(error).key).toBe(key);
  });
});
