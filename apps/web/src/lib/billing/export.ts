import type { BillingResult } from "@bitacora/billing";
import Papa from "papaparse";

// CSV exports of billing runs for the accountant: one row per run, or one row per bill line.
// Spanish headers, amounts as plain decimals ("1525.50") so spreadsheets read them as numbers,
// and a byte-order mark so Excel opens the accents correctly.

export interface RunExportRow {
  number: number | null;
  status: "draft" | "issued" | "void";
  customer: string;
  taxId: string | null;
  contractRef: string | null;
  /** Local dates, inclusive. */
  from: string;
  to: string;
  issuedOn: string | null;
  dueOn: string | null;
  result: BillingResult;
  paidCents: number;
  outstandingCents: number;
  voidReason: string | null;
  /** Machine id → name, from the run's engine input. */
  machineNames: Record<string, string>;
}

const STATUS = { draft: "Borrador", issued: "Emitido", void: "Anulado" } as const;

const dollars = (cents: number): string => {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

const csv = (rows: Record<string, string | number>[], fields: string[]) => `﻿${Papa.unparse({ fields, data: rows.map((r) => fields.map((f) => r[f] ?? "")) })}\r\n`;

export function runsCsv(runs: RunExportRow[]): string {
  const fields = ["Número", "Estado", "Cliente", "NIT/NRC", "Contrato", "Desde", "Hasta", "Emitido", "Vence", "Subtotal", "IVA", "Total", "Pagado", "Saldo", "Motivo de anulación"];
  return csv(
    runs.map((r) => ({
      Número: r.number ?? "",
      Estado: STATUS[r.status],
      Cliente: r.customer,
      "NIT/NRC": r.taxId ?? "",
      Contrato: r.contractRef ?? "",
      Desde: r.from,
      Hasta: r.to,
      Emitido: r.issuedOn ?? "",
      Vence: r.dueOn ?? "",
      Subtotal: dollars(r.result.subtotalCents),
      IVA: dollars(r.result.taxCents),
      Total: dollars(r.result.totalCents),
      Pagado: r.status === "issued" ? dollars(r.paidCents) : "",
      Saldo: r.status === "issued" ? dollars(r.outstandingCents) : "",
      "Motivo de anulación": r.voidReason ?? "",
    })),
    fields,
  );
}

const UNITS: Record<string, string> = { hour: "hora", day: "día", week: "semana", month: "mes", unit: "unidad", flat: "fijo" };

export function linesCsv(runs: RunExportRow[]): string {
  const fields = ["Número", "Estado", "Cliente", "Desde", "Hasta", "Tipo", "Máquina", "Descripción", "Cantidad", "Unidad", "Precio unitario", "Importe"];
  return csv(
    runs.flatMap((r) =>
      r.result.lines.map((l) => ({
        Número: r.number ?? "",
        Estado: STATUS[r.status],
        Cliente: r.customer,
        Desde: r.from,
        Hasta: r.to,
        Tipo: l.code,
        Máquina: l.machineId ? (r.machineNames[l.machineId] ?? l.machineId) : "",
        Descripción: l.explanation_es,
        Cantidad: l.quantity,
        Unidad: UNITS[l.unit] ?? l.unit,
        "Precio unitario": dollars(l.unitPriceCents),
        Importe: dollars(l.amountCents),
      })),
    ),
    fields,
  );
}
