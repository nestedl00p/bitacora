import { localDate } from "./time";

export type Lang = "es" | "en";

const MONTHS: Record<Lang, string[]> = {
  es: ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sept", "oct", "nov", "dic"],
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
};

/** "$1,234.56" — El Salvador uses USD with US-style separators. */
export function money(cents: number): string {
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const dollars = Math.floor(abs / 100).toLocaleString("en-US");
  return `${sign}$${dollars}.${String(abs % 100).padStart(2, "0")}`;
}

/** Up to two decimals, trailing zeros dropped: 2.5, 3, 0.25. */
export function num(n: number): string {
  return String(Math.round(n * 100) / 100);
}

const parts = (date: string) => {
  const [y, m, d] = date.split("-").map(Number);
  return { y: y!, m: m!, d: d! };
};

function fmtDay(date: string, lang: Lang, withMonth = true): string {
  const { m, d } = parts(date);
  const month = MONTHS[lang][m - 1];
  if (!withMonth) return String(d);
  return lang === "es" ? `${d} ${month}` : `${month} ${d}`;
}

/** Local date range of [startMs, endMs): "12–14 oct", "12 oct", "30 sept – 2 oct". */
export function dateRange(startMs: number, endMs: number, tz: string, lang: Lang): string {
  const a = localDate(startMs, tz);
  const b = localDate(Math.max(startMs, endMs - 1), tz);
  if (a === b) return fmtDay(a, lang);
  const pa = parts(a);
  const pb = parts(b);
  if (pa.y === pb.y && pa.m === pb.m) {
    return lang === "es" ? `${pa.d}–${fmtDay(b, lang)}` : `${fmtDay(a, lang)}–${pb.d}`;
  }
  return `${fmtDay(a, lang)} – ${fmtDay(b, lang)}`;
}

const UNIT_NAMES: Record<Lang, Record<string, [string, string]>> = {
  es: { hour: ["hora", "horas"], day: ["día", "días"], week: ["semana", "semanas"], month: ["mes", "meses"] },
  en: { hour: ["hour", "hours"], day: ["day", "days"], week: ["week", "weeks"], month: ["month", "months"] },
};

export function unitName(unit: string, quantity: number, lang: Lang): string {
  const names = UNIT_NAMES[lang][unit];
  if (!names) return unit;
  return quantity === 1 ? names[0] : names[1];
}

export const qtyUnit = (quantity: number, unit: string, lang: Lang): string =>
  `${num(quantity)} ${unitName(unit, quantity, lang)}`;

const REASONS: Record<Lang, Record<string, string>> = {
  es: {
    repair: "reparación",
    parts: "espera de repuestos",
    customer_damage: "daño del cliente",
    weather: "clima",
    maintenance: "mantenimiento",
    other: "otro",
  },
  en: {
    repair: "repair",
    parts: "waiting for parts",
    customer_damage: "customer damage",
    weather: "weather",
    maintenance: "maintenance",
    other: "other",
  },
};

export const reasonLabel = (code: string, lang: Lang): string => REASONS[lang][code] ?? code;
