/** "12 oct 2026" in the org's time zone. */
export function formatDate(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", year: "numeric", timeZone }).format(new Date(iso));
}

/** "12 oct, 09:30" in the org's time zone. */
export function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("es-SV", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone }).format(
    new Date(iso),
  );
}
