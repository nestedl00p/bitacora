// Spreadsheet → contracts. Pure, so the browser preview and the server action run exactly
// the same code (the server never trusts what the browser computed).
import { parseDollars } from "../money";
import { normalizePhone } from "../phone";
import { addDays, isLocalDate, wallToIso } from "../time";

/** A spreadsheet cell after reading. Date cells arrive as ISO wall-clock strings ("2026-10-12" or "2026-10-12T08:30"). */
export type Cell = string | number | boolean | null;

export const FIELDS = [
  "customer",
  "customerPhone",
  "customerTaxId",
  "customerEmail",
  "machine",
  "serial",
  "category",
  "start",
  "end",
  "reference",
  "rateHour",
  "rateDay",
  "rateWeek",
  "rateMonth",
  "notes",
] as const;
export type Field = (typeof FIELDS)[number];
export const REQUIRED_FIELDS: readonly Field[] = ["customer", "machine", "start"];

/** Field → column index, or null when the sheet has no such column. */
export type Mapping = Record<Field, number | null>;

const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Header names seen in Spanish and English rental schedules, already folded.
const SYNONYMS: Record<Field, string[]> = {
  customer: ["cliente", "customer", "razon social", "empresa", "nombre cliente", "arrendatario"],
  customerPhone: ["telefono", "tel", "celular", "whatsapp", "phone", "movil", "telefono cliente"],
  customerTaxId: ["nit", "nrc", "dui", "tax id", "nit cliente"],
  customerEmail: ["correo", "email", "e mail", "correo electronico"],
  machine: ["maquina", "equipo", "machine", "maquinaria", "unidad", "nombre maquina"],
  serial: ["serie", "serial", "no serie", "numero de serie", "placa", "vin"],
  category: ["categoria", "tipo", "category", "tipo de equipo", "clase"],
  start: ["inicio", "fecha inicio", "desde", "start", "fecha de inicio", "entrega", "fecha entrega", "salida"],
  end: ["fin", "fecha fin", "hasta", "end", "fecha de fin", "devolucion", "fecha devolucion", "retorno", "fecha final"],
  reference: ["contrato", "no contrato", "n contrato", "nro contrato", "num contrato", "numero contrato", "numero de contrato", "contract", "referencia", "ref", "orden"],
  rateHour: ["tarifa hora", "precio hora", "hora", "por hora", "hourly rate"],
  rateDay: ["tarifa dia", "precio dia", "tarifa diaria", "dia", "por dia", "tarifa", "precio", "daily rate"],
  rateWeek: ["tarifa semana", "precio semana", "tarifa semanal", "semana", "por semana", "weekly rate"],
  rateMonth: ["tarifa mes", "precio mes", "tarifa mensual", "mes", "por mes", "monthly rate"],
  notes: ["notas", "observaciones", "comentarios", "nota", "notes", "obra", "proyecto"],
};

/** Best guess of which column holds which field, from the header row. */
export function guessMapping(headers: readonly string[]): Mapping {
  const folded = headers.map((h) => fold(String(h ?? "")));
  const used = new Set<number>();
  const mapping = Object.fromEntries(FIELDS.map((f) => [f, null])) as Mapping;
  // Exact matches first, then headers that start with a synonym ("Fecha inicio alquiler").
  for (const exact of [true, false]) {
    for (const field of FIELDS) {
      if (mapping[field] !== null) continue;
      const idx = folded.findIndex(
        (h, i) => !used.has(i) && h !== "" && SYNONYMS[field].some((s) => (exact ? h === s : h.startsWith(`${s} `))),
      );
      if (idx >= 0) {
        mapping[field] = idx;
        used.add(idx);
      }
    }
  }
  return mapping;
}

export type DateOrder = "dmy" | "mdy";

const MONTHS: Record<string, number> = {
  ene: 1, jan: 1, feb: 2, mar: 3, abr: 4, apr: 4, may: 5, jun: 6, jul: 7, ago: 8, aug: 8,
  sep: 9, set: 9, oct: 10, nov: 11, dic: 12, dec: 12,
};

const pad = (n: number) => String(n).padStart(2, "0");

/** A local date and optional time from a cell; null when blank, undefined when unreadable. */
export function parseDateCell(cell: Cell, order: DateOrder): { date: string; time: string | null } | null | undefined {
  if (cell === null || cell === "" || typeof cell === "boolean") return cell === null || cell === "" ? null : undefined;
  if (typeof cell === "number") {
    // An Excel serial date that wasn't formatted as a date (days since 1899-12-30).
    if (cell < 20000 || cell > 80000) return undefined;
    const ms = Math.round((cell - 25569) * 86400_000);
    const d = new Date(ms);
    const date = d.toISOString().slice(0, 10);
    const time = d.getUTCHours() || d.getUTCMinutes() ? `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : null;
    return { date, time };
  }
  const s = cell.trim().toLowerCase();
  let y: number, m: number, d: number;
  let rest = "";
  let match: RegExpMatchArray | null;
  if ((match = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(.*)$/))) {
    [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
    rest = match[4]!;
  } else if ((match = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})(?!\d)(.*)$/))) {
    const a = Number(match[1]);
    const b = Number(match[2]);
    [d, m] = order === "dmy" ? [a, b] : [b, a];
    y = Number(match[3]);
    if (y < 100) y += 2000;
    rest = match[4]!;
  } else if ((match = s.match(/^(\d{1,2})(?:\s+de)?[\s/-]+([a-z]{3})[a-z]*\.?(?:\s+de)?[\s/-]+(\d{4})(.*)$/))) {
    d = Number(match[1]);
    m = MONTHS[match[2]!] ?? 0;
    y = Number(match[3]);
    rest = match[4]!;
  } else {
    return undefined;
  }
  const date = `${y}-${pad(m)}-${pad(d)}`;
  if (!isLocalDate(date)) return undefined;

  rest = rest.replace(/^[t,\s]+/, "").trim();
  if (rest === "") return { date, time: null };
  const t = rest.match(/^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(a\.?\s?m\.?|p\.?\s?m\.?)?$/);
  if (!t) return undefined;
  let h = Number(t[1]);
  const min = Number(t[2]);
  const ampm = t[3]?.replace(/[.\s]/g, "");
  if (ampm === "pm" && h < 12) h += 12;
  if (ampm === "am" && h === 12) h = 0;
  if (h > 23 || min > 59) return undefined;
  return { date, time: `${pad(h)}:${pad(min)}` };
}

export interface ImportOptions {
  dateOrder: DateOrder;
  timezone: string;
  /** Now, as an ISO instant; contracts that ended before it are imported as closed. */
  now: string;
}

export type IssueCode =
  | "missing_customer"
  | "missing_machine"
  | "missing_start"
  | "bad_start"
  | "bad_end"
  | "end_before_start"
  | "bad_rate"
  | "bad_phone"
  | "machine_overlap"
  | "customer_mismatch";

export interface RowIssue {
  code: IssueCode;
  /** Extra detail for the message, e.g. the clashing row number. */
  detail?: string;
  /** Errors exclude the row; warnings keep it. */
  level: "error" | "warning";
}

export interface RowResult {
  /** 1-based row number in the sheet, counting the header row. */
  rowNumber: number;
  issues: RowIssue[];
  /** Index into payload.contracts when the row is imported. */
  contract: number | null;
}

export interface RateOverrides {
  hour?: number;
  day?: number;
  week?: number;
  month?: number;
}

export interface ImportPayload {
  customers: { name: string; phone_whatsapp?: string; tax_id?: string; email?: string }[];
  machines: { name: string; serial?: string; category?: string }[];
  contracts: {
    customer: string;
    reference?: string;
    start_at: string;
    end_at: string | null;
    status: "active" | "closed";
    notes?: string;
    machines: { machine: string; on_rent_at: string; off_rent_at: string | null; rate_overrides?: RateOverrides }[];
  }[];
}

export interface ImportPlan {
  rows: RowResult[];
  payload: ImportPayload;
}

const text = (cell: Cell | undefined): string => (cell === null || cell === undefined ? "" : String(cell).trim().replace(/\s+/g, " "));
const key = (s: string) => s.toLowerCase();

/**
 * Turns sheet rows (header excluded) into an import payload. Each row is one machine on one
 * contract. Rows with the same contract number, or else the same customer and start date, form
 * one contract. Dates without a time start at 00:00, and an end date without a time includes
 * that whole day (the machine comes off rent at midnight after it).
 */
export function planImport(rows: readonly (readonly Cell[])[], mapping: Mapping, options: ImportOptions): ImportPlan {
  const get = (row: readonly Cell[], field: Field): Cell => {
    const idx = mapping[field];
    return idx === null ? null : (row[idx] ?? null);
  };
  const nowMs = Date.parse(options.now);

  const results: RowResult[] = [];
  const customers = new Map<string, ImportPayload["customers"][number]>();
  const machines = new Map<string, ImportPayload["machines"][number]>();
  const groups = new Map<string, { customer: string; rows: number[]; contract: ImportPayload["contracts"][number] }>();
  const bookings = new Map<string, { start: number; end: number; rowNumber: number }[]>();

  rows.forEach((row, i) => {
    const rowNumber = i + 2;
    if (row.every((c) => text(c) === "")) return;
    const issues: RowIssue[] = [];
    const error = (code: IssueCode, detail?: string) => issues.push({ code, detail, level: "error" });
    const warn = (code: IssueCode, detail?: string) => issues.push({ code, detail, level: "warning" });

    const customer = text(get(row, "customer"));
    const machine = text(get(row, "machine"));
    if (!customer) error("missing_customer");
    if (!machine) error("missing_machine");

    const start = parseDateCell(get(row, "start"), options.dateOrder);
    const end = parseDateCell(get(row, "end"), options.dateOrder);
    if (start === null) error("missing_start");
    else if (start === undefined) error("bad_start", text(get(row, "start")));
    if (end === undefined) error("bad_end", text(get(row, "end")));

    const startIso = start ? wallToIso(start.date, start.time ?? "00:00", options.timezone) : null;
    const endIso = end
      ? end.time
        ? wallToIso(end.date, end.time, options.timezone)
        : wallToIso(addDays(end.date, 1), "00:00", options.timezone)
      : null;
    if (startIso && endIso && Date.parse(endIso) <= Date.parse(startIso)) error("end_before_start");

    const rates: RateOverrides = {};
    for (const [field, tier] of [
      ["rateHour", "hour"],
      ["rateDay", "day"],
      ["rateWeek", "week"],
      ["rateMonth", "month"],
    ] as const) {
      const cell = get(row, field);
      const cents = parseDollars(typeof cell === "boolean" ? undefined : cell);
      if (cents === undefined) error("bad_rate", text(cell));
      else if (cents !== null && cents > 0) rates[tier] = cents;
    }

    let phone: string | undefined;
    const phoneCell = get(row, "customerPhone");
    const parsedPhone = normalizePhone(typeof phoneCell === "boolean" ? null : phoneCell);
    if (parsedPhone === undefined) warn("bad_phone", text(phoneCell));
    else if (parsedPhone) phone = parsedPhone;

    // The same machine twice at overlapping times can't be right.
    if (machine && startIso && issues.every((x) => x.level !== "error")) {
      const span = { start: Date.parse(startIso), end: endIso ? Date.parse(endIso) : Infinity, rowNumber };
      const clash = bookings.get(key(machine))?.find((b) => b.start < span.end && span.start < b.end);
      if (clash) error("machine_overlap", String(clash.rowNumber));
      else bookings.set(key(machine), [...(bookings.get(key(machine)) ?? []), span]);
    }

    const reference = text(get(row, "reference"));
    const groupKey = reference ? `ref:${key(reference)}` : `${key(customer)}|${startIso}`;
    const group = groups.get(groupKey);
    if (group && key(group.customer) !== key(customer) && customer) error("customer_mismatch", group.customer);

    const ok = issues.every((x) => x.level !== "error");
    results.push({ rowNumber, issues, contract: null });
    if (!ok || !startIso) return;

    const c = customers.get(key(customer)) ?? { name: customer };
    if (phone && !c.phone_whatsapp) c.phone_whatsapp = phone;
    const taxId = text(get(row, "customerTaxId"));
    if (taxId && !c.tax_id) c.tax_id = taxId;
    const email = text(get(row, "customerEmail"));
    if (email && !c.email) c.email = email;
    customers.set(key(customer), c);

    const mc = machines.get(key(machine)) ?? { name: machine };
    const serial = text(get(row, "serial"));
    if (serial && !mc.serial) mc.serial = serial;
    const category = text(get(row, "category"));
    if (category && !mc.category) mc.category = category;
    machines.set(key(machine), mc);

    const g = group ?? {
      customer,
      rows: [],
      contract: { customer, start_at: startIso, end_at: endIso, status: "active" as const, machines: [] },
    };
    if (reference) g.contract.reference = reference;
    const notes = text(get(row, "notes"));
    if (notes) g.contract.notes = g.contract.notes ? `${g.contract.notes}; ${notes}` : notes;
    g.contract.machines.push({
      machine,
      on_rent_at: startIso,
      off_rent_at: endIso,
      ...(Object.keys(rates).length ? { rate_overrides: rates } : {}),
    });
    g.rows.push(results.length - 1);
    groups.set(groupKey, g);
  });

  const contracts: ImportPayload["contracts"] = [];
  for (const g of groups.values()) {
    const c = g.contract;
    const starts = c.machines.map((m) => Date.parse(m.on_rent_at));
    c.start_at = new Date(Math.min(...starts)).toISOString();
    const open = c.machines.some((m) => m.off_rent_at === null);
    c.end_at = open ? null : new Date(Math.max(...c.machines.map((m) => Date.parse(m.off_rent_at!)))).toISOString();
    c.status = c.end_at !== null && Date.parse(c.end_at) <= nowMs ? "closed" : "active";
    for (const r of g.rows) results[r]!.contract = contracts.length;
    contracts.push(c);
  }

  return {
    rows: results,
    payload: { customers: [...customers.values()], machines: [...machines.values()], contracts },
  };
}
