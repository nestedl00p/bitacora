/**
 * Normalizes a phone number to E.164 for WhatsApp. Eight-digit numbers are taken as
 * El Salvador (+503). Returns null for blanks and undefined for anything unreadable.
 */
export function normalizePhone(input: string | number | null | undefined, countryCode = "503"): string | null | undefined {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (raw === "") return null;
  const digits = raw.replace(/[\s().-]/g, "");
  if (/^\+[1-9]\d{7,14}$/.test(digits)) return digits;
  if (/^00[1-9]\d{7,14}$/.test(digits)) return `+${digits.slice(2)}`;
  if (/^\d{8}$/.test(digits)) return `+${countryCode}${digits}`;
  if (digits.startsWith(countryCode) && /^\d{11}$/.test(digits)) return `+${digits}`;
  return undefined;
}

/** "+50370001234" → "7000-1234" for El Salvador numbers, otherwise unchanged. */
export function formatPhone(e164: string | null | undefined): string {
  if (!e164) return "";
  const m = e164.match(/^\+503(\d{4})(\d{4})$/);
  return m ? `${m[1]}-${m[2]}` : e164;
}

/** wa.me link that opens the user's own WhatsApp with a message to this number ready to send. */
export const waLink = (e164: string, body = "") => `https://wa.me/${e164.replace(/\D/g, "")}${body ? `?text=${encodeURIComponent(body)}` : ""}`;
