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
    dollars(x.expenseCents),
    dollars(x.marginCents),
    x.services,
    x.repairs,
    x.fuelLiters,
    x.missingCosts,
  ];
  const data = [...[...s.machines].sort((a, b) => a.name.localeCompare(b.name, "es")).map((x) => row(x.name, x)), row(`Total ${s.year}`, s.totals)];
  return `﻿${Papa.unparse({ fields: [...FIELDS], data })}\r\n`;
}
