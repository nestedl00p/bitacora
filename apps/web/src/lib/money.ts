/**
 * Parses an amount in dollars as typed or exported from a spreadsheet ("150", "$1,234.50",
 * "1234,5") into integer cents. Returns null for blanks and undefined for anything unreadable.
 */
export function parseDollars(input: string | number | null | undefined): number | null | undefined {
  if (input === null || input === undefined) return null;
  if (typeof input === "number") return Number.isFinite(input) && input >= 0 ? Math.round(input * 100) : undefined;
  let s = input.trim().replace(/^(US)?\$|\s|USD$/gi, "");
  if (s === "") return null;
  // A comma followed by exactly 1–2 digits at the end is a decimal comma ("1234,5", "1.234,50").
  if (/,\d{1,2}$/.test(s)) s = s.replace(/\./g, "").replace(",", ".");
  else s = s.replace(/,/g, "");
  if (!/^\d+(\.\d+)?$/.test(s)) return undefined;
  return Math.round(Number(s) * 100);
}

/** Cents as a plain dollar amount for form inputs: 15000 → "150", 1550 → "15.50". */
export function centsToInput(cents: number | null | undefined): string {
  if (cents === null || cents === undefined) return "";
  return cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2);
}
