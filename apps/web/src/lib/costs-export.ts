import type { YearSummary } from "@bitacora/maintenance";
import Papa from "papaparse";

// CSV of the yearly cost report, one row per machine plus a total, in the same style as the
// billing exports: Spanish headers, plain decimal amounts and a byte-order mark for Excel.

const dollars = (cents: number): string => {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, "0")}`;
};

const FIELDS = [
  "Máquina",
  "Ingresos cobrados",
  "Otros ingresos",
  "Ingresos",
  "Servicios",
  "Reparaciones",
  "Repuestos",
  "Combustible",
  "Otros gastos",
  "Gastos",
  "Margen",
  "Servicios (n.º)",
  "Reparaciones (n.º)",
  "Litros",
  "Sin costo (n.º)",
] as const;

export function costsCsv(s: YearSummary): string {
  const row = (name: string, x: YearSummary["totals"]) => [
    name,
    dollars(x.billedCents),
    dollars(x.manualIncomeCents),
    dollars(x.incomeCents),
    dollars(x.serviceCents),
    dollars(x.repairCents),
    dollars(x.partsCents),
    dollars(x.fuelCents),
    dollars(x.otherCents),
    dollars(x.expenseCents),
    dollars(x.marginCents),
    x.services,
    x.repairs,
    x.fuelLiters,
    x.missingCosts,
  ];
  const rows = [...s.machines].sort((a, b) => a.name.localeCompare(b.name, "es")).map((x) => row(x.name, x));
  // General expenses (not for a machine) are in the total's expenses; a row of their own shows them.
  const general = s.generalCents ? [["Gastos generales", "", "", "", "", "", "", "", "", dollars(s.generalCents), dollars(-s.generalCents), "", "", "", ""]] : [];
  const data = [...rows, ...general, row(`Total ${s.year}`, s.totals)];
  return `﻿${Papa.unparse({ fields: [...FIELDS], data })}\r\n`;
}

export interface ExpenseExportRow {
  paidOn: string;
  amountCents: number;
  supplier: string | null;
  supplierTaxId: string | null;
  ccfNumber: string | null;
  paidWith: string;
  account: string | null;
  transactionRef: string | null;
  machine: string | null;
  paidFor: string;
  receipt: boolean;
  notes: string | null;
}

/** CSV of the year's expenses for the accountant: one row per payment with its CCF. */
export function expensesCsv(rows: ExpenseExportRow[]): string {
  const fields = ["Fecha", "Monto", "Proveedor", "NIT/NRC", "CCF", "Pagado con", "Cuenta", "Transacción", "Máquina", "Pagó", "Comprobante", "Notas"];
  const data = rows.map((r) => [
    r.paidOn,
    dollars(r.amountCents),
    r.supplier ?? "",
    r.supplierTaxId ?? "",
    r.ccfNumber ?? "",
    r.paidWith,
    r.account ?? "",
    r.transactionRef ?? "",
    r.machine ?? "",
    r.paidFor,
    r.receipt ? "Sí" : "No",
    r.notes ?? "",
  ]);
  return `﻿${Papa.unparse({ fields, data })}\r\n`;
}
