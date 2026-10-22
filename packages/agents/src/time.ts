import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

// Agents speak in the org's wall-clock time ("2026-10-21T07:00"); the database stores instants.

const LOCAL = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::\d{2})?$/;

/** A local wall-clock time in the org's zone as an ISO instant; null when it isn't one. */
export function localToIso(local: string, timeZone: string): string | null {
  const m = LOCAL.exec(local.trim());
  if (!m) return null;
  const d = fromZonedTime(`${m[1]}T${m[2]}:${m[3]}:00`, timeZone);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/** "2026-10-21T07:00": an instant as the org's wall-clock time, for the model. */
export const isoToLocal = (iso: string | Date, timeZone: string) => formatInTimeZone(iso, timeZone, "yyyy-MM-dd'T'HH:mm");

/** "2026-10-21": the org's calendar date. */
export const localDate = (iso: string | Date, timeZone: string) => formatInTimeZone(iso, timeZone, "yyyy-MM-dd");

const WEEKDAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** "martes 21 oct, 07:42": a human time in Spanish, 24-hour clock (as in WhatsApp messages). */
export function spokenTime(iso: string | Date, timeZone: string): string {
  const [y, mo, d, h, mi] = formatInTimeZone(iso, timeZone, "yyyy-M-d-HH-mm").split("-");
  const dow = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d))).getUTCDay();
  return `${WEEKDAYS[dow]} ${Number(d)} ${MONTHS[Number(mo) - 1]}, ${h}:${mi}`;
}

/** The line every message to an agent starts with, so it knows "now" without the system prompt changing. */
export const receivedLine = (now: Date, timeZone: string) => `[Ahora: ${isoToLocal(now, timeZone)} (${spokenTime(now, timeZone)}), zona ${timeZone}]`;
