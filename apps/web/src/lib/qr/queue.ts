import { isFinalError, type ReadingKind, type ReasonCode, type ReportError, type ReportKind, type ReportResponse } from "./types";

// Offline queue for the QR reporter. Every report is stored on the device first and then sent,
// so a report made without signal is never lost: it waits here (IndexedDB in the browser) with
// the device's timestamp and goes out when the connection is back. The server recognises a
// report by its id, so sending one twice is harmless.

export interface QueuedReport {
  /** Generated on the device; the server's idempotency key. */
  id: string;
  token: string;
  machineName: string;
  kind: ReportKind;
  /** When it happened, by the device clock (ISO). */
  at: string;
  reason?: ReasonCode;
  readingKind?: ReadingKind;
  hourMeter?: number;
  /** A fuel fill's liters. */
  liters?: number;
  notes?: string;
  pin: string;
  photo?: Blob;
  /** Device time the report was made; sending order. */
  createdAt: number;
  attempts: number;
  /** Last failure. A final error waits for the person to fix or discard the report. */
  error?: ReportError;
  /** Earliest next automatic try after a temporary failure (ms). */
  retryAt?: number;
}

export interface ReportStore {
  all(): Promise<QueuedReport[]>;
  put(report: QueuedReport): Promise<void>;
  remove(id: string): Promise<void>;
}

export type Send = (report: QueuedReport) => Promise<ReportResponse>;

export interface Delivered {
  report: QueuedReport;
  response: Extract<ReportResponse, { ok: true }>;
}

export interface FlushResult {
  delivered: Delivered[];
  /** Reports that failed in this pass (final or temporary), with the error recorded on them. */
  failed: QueuedReport[];
  /** Still queued after the pass. */
  pending: QueuedReport[];
}

/** Wait before retrying after the n-th temporary failure: 5 s, 10 s, 20 s … up to 5 min. */
export const retryDelay = (attempts: number): number => Math.min(5_000 * 2 ** Math.max(0, attempts - 1), 300_000);

const byAge = (a: QueuedReport, b: QueuedReport) => a.createdAt - b.createdAt || a.id.localeCompare(b.id);

/**
 * Sends queued reports, oldest first. A machine's reports must arrive in order (a "down" before
 * the "up" that ends it), so once one of a machine's reports can't be sent its later reports
 * wait too. A network failure ends the pass. `force` ignores the retry timers (the person
 * tapped "retry"); reports with a final error are only sent again after they are edited.
 */
export async function flush(store: ReportStore, send: Send, opts: { now?: number; force?: boolean } = {}): Promise<FlushResult> {
  const now = opts.now ?? Date.now();
  const queue = (await store.all()).sort(byAge);
  const blocked = new Set<string>();
  const delivered: Delivered[] = [];
  const failed: QueuedReport[] = [];
  let offline = false;

  for (const report of queue) {
    if (offline || blocked.has(report.token)) continue;
    const waiting = (report.error && isFinalError(report.error)) || (!opts.force && report.retryAt !== undefined && report.retryAt > now);
    if (waiting) {
      blocked.add(report.token);
      continue;
    }

    const response = await send(report);
    if (response.ok) {
      await store.remove(report.id);
      delivered.push({ report, response });
      continue;
    }

    const attempts = report.attempts + 1;
    const updated: QueuedReport = {
      ...report,
      attempts,
      error: response.error,
      retryAt: isFinalError(response.error) ? undefined : now + retryDelay(attempts),
    };
    await store.put(updated);
    failed.push(updated);
    blocked.add(report.token);
    if (response.error === "network") offline = true;
  }

  return { delivered, failed, pending: (await store.all()).sort(byAge) };
}

/** A report fixed by the person (usually a new PIN), ready to send again. */
export const retried = (report: QueuedReport, changes: Partial<Pick<QueuedReport, "pin">>): QueuedReport => ({
  ...report,
  ...changes,
  error: undefined,
  retryAt: undefined,
});

/** POSTs a report to the server route. Never throws: transport problems come back as errors. */
export async function sendReport(report: QueuedReport, fetchImpl: typeof fetch = fetch): Promise<ReportResponse> {
  const body = new FormData();
  body.set("id", report.id);
  body.set("kind", report.kind);
  body.set("at", report.at);
  body.set("pin", report.pin);
  if (report.reason) body.set("reason", report.reason);
  if (report.readingKind) body.set("reading_kind", report.readingKind);
  if (report.hourMeter !== undefined) body.set("hour_meter", String(report.hourMeter));
  if (report.liters !== undefined) body.set("liters", String(report.liters));
  if (report.notes) body.set("notes", report.notes);
  if (report.photo) body.set("photo", report.photo, `foto.${report.photo.type.split("/")[1] ?? "jpg"}`);

  let res: Response;
  try {
    res = await fetchImpl(`/api/qr/${encodeURIComponent(report.token)}`, {
      method: "POST",
      body,
      signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(30_000) : undefined,
    });
  } catch {
    return { ok: false, error: "network" };
  }
  const json = (await res.json().catch(() => null)) as ReportResponse | null;
  if (json && typeof json.ok === "boolean") return json;
  return { ok: false, error: "server" };
}

/** In-memory store, for tests and for browsers without IndexedDB. */
export function memoryStore(initial: QueuedReport[] = []): ReportStore {
  const rows = new Map(initial.map((r) => [r.id, r]));
  return {
    all: async () => [...rows.values()],
    put: async (r) => void rows.set(r.id, r),
    remove: async (id) => void rows.delete(id),
  };
}

/** RFC 4122 v4 id. crypto.randomUUID only exists on https, and the reporter may run on plain http on a LAN. */
export function newId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
