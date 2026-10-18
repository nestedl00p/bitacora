import { PDFDocument } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { dbErrorKey } from "../src/lib/db-errors";
import { formatDuration } from "../src/lib/format";
import { qrMatrix, qrPath, reporterUrl } from "../src/lib/qr/code";
import { labelSheet } from "../src/lib/qr/labels";
import { flush, memoryStore, newId, type QueuedReport, retried, retryDelay, sendReport } from "../src/lib/qr/queue";
import type { ReportResponse } from "../src/lib/qr/types";

const ok = (result: "opened" | "closed" | "recorded" = "opened"): ReportResponse => ({
  ok: true,
  result,
  adjusted: false,
  duplicate: false,
  startedAt: null,
  endedAt: null,
  hourMeter: null,
  flags: [],
  machine: null,
});

let seq = 0;
function report(over: Partial<QueuedReport> = {}): QueuedReport {
  seq++;
  return {
    id: `r${seq}`,
    token: "tok-a",
    machineName: "Retro 3",
    kind: "down",
    at: "2026-10-15T15:00:00.000Z",
    reason: "repair",
    pin: "2580",
    createdAt: seq,
    attempts: 0,
    ...over,
  };
}

describe("offline queue", () => {
  it("sends oldest first and empties the queue", async () => {
    const down = report();
    const up = report({ kind: "up", reason: undefined });
    const store = memoryStore([up, down]);
    const sent: string[] = [];
    const res = await flush(store, async (r) => (sent.push(r.id), ok()));
    expect(sent).toEqual([down.id, up.id]);
    expect(res.delivered.map((d) => d.report.id)).toEqual([down.id, up.id]);
    expect(res.pending).toEqual([]);
  });

  it("keeps everything when there is no signal, and stops at the first network failure", async () => {
    const a = report();
    const b = report({ token: "tok-b" });
    const store = memoryStore([a, b]);
    const send = vi.fn(async (): Promise<ReportResponse> => ({ ok: false, error: "network" }));
    const res = await flush(store, send, { now: 1_000 });
    expect(send).toHaveBeenCalledTimes(1);
    expect(res.pending.map((r) => r.id)).toEqual([a.id, b.id]);
    expect(res.pending[0]).toMatchObject({ attempts: 1, error: "network", retryAt: 1_000 + retryDelay(1) });
  });

  it("waits for the retry timer unless forced", async () => {
    const store = memoryStore([report({ attempts: 2, error: "server", retryAt: 50_000 })]);
    const send = vi.fn(async () => ok());
    expect((await flush(store, send, { now: 10_000 })).pending).toHaveLength(1);
    expect(send).not.toHaveBeenCalled();
    expect((await flush(store, send, { now: 10_000, force: true })).pending).toHaveLength(0);
  });

  it("holds a machine's later reports behind one that needs fixing, but not other machines'", async () => {
    const down = report();
    const up = report({ kind: "up", reason: undefined });
    const other = report({ token: "tok-b" });
    const store = memoryStore([down, up, other]);
    const send = vi.fn(async (r: QueuedReport): Promise<ReportResponse> => (r.id === down.id ? { ok: false, error: "bad_pin" } : ok()));

    const first = await flush(store, send);
    expect(send.mock.calls.map(([r]) => r.id)).toEqual([down.id, other.id]);
    expect(first.pending.map((r) => r.id)).toEqual([down.id, up.id]);
    expect(first.pending[0]).toMatchObject({ error: "bad_pin", retryAt: undefined });

    // A final error is not retried on its own, even when forced…
    send.mockClear();
    await flush(store, send, { force: true });
    expect(send).not.toHaveBeenCalled();

    // …only after the person fixes it; then the held "up" follows in order.
    await store.put(retried(first.pending[0]!, { pin: "3691" }));
    send.mockImplementation(async () => ok());
    const second = await flush(store, send);
    expect(send.mock.calls.map(([r]) => [r.id, r.pin])).toEqual([
      [down.id, "3691"],
      [up.id, "2580"],
    ]);
    expect(second.pending).toEqual([]);
  });

  it("backs off from 5 s up to 5 min", () => {
    expect([1, 2, 3, 10].map(retryDelay)).toEqual([5_000, 10_000, 20_000, 300_000]);
  });

  it("posts the report as a form, photo included, and never throws", async () => {
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init!.body as FormData;
      expect(Object.fromEntries([...body.keys()].map((k) => [k, typeof body.get(k)]))).toEqual({
        id: "string",
        kind: "string",
        at: "string",
        pin: "string",
        reason: "string",
        notes: "string",
        photo: "object",
      });
      return Response.json(ok());
    });
    const r = report({ token: "a/b", notes: "Fuga", photo: new Blob(["x"], { type: "image/jpeg" }) });
    expect(await sendReport(r, fetchImpl as unknown as typeof fetch)).toEqual(ok());
    expect(fetchImpl.mock.calls[0]![0]).toBe("/api/qr/a%2Fb");

    const reading = report({
      kind: "reading",
      readingKind: "shift_start",
      hourMeter: 4305.5,
      reason: undefined,
      notes: undefined,
      photo: new Blob(["x"], { type: "image/jpeg" }),
    });
    const readingFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = init!.body as FormData;
      expect(Object.fromEntries([...body.keys()].map((k) => [k, body.get(k)]))).toMatchObject({
        kind: "reading",
        reading_kind: "shift_start",
        hour_meter: "4305.5",
      });
      expect(body.get("photo")).toBeInstanceOf(Blob);
      return Response.json(ok("recorded"));
    });
    expect(await sendReport(reading, readingFetch as unknown as typeof fetch)).toEqual(ok("recorded"));

    const offline = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await sendReport(r, offline as unknown as typeof fetch)).toEqual({ ok: false, error: "network" });
    const html = vi.fn(async () => new Response("<html>502</html>", { status: 502 }));
    expect(await sendReport(r, html as unknown as typeof fetch)).toEqual({ ok: false, error: "server" });
  });

  it("makes v4 ids", () => {
    expect(newId()).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
});

describe("QR codes and labels", () => {
  it("points labels at the reporter page", () => {
    expect(reporterUrl("https://app.example/", "abc")).toBe("https://app.example/m/abc");
  });

  it("draws every dark module exactly once", () => {
    const qr = qrMatrix("https://app.example/m/uR3FNEZr_sz4meaQl6wcjEd8");
    let dark = 0;
    for (let r = 0; r < qr.size; r++) for (let c = 0; c < qr.size; c++) if (qr.dark(r, c)) dark++;
    const width = [...qrPath(qr).matchAll(/h(\d+)/g)].reduce((s, m) => s + Number(m[1]), 0);
    expect(width).toBe(dark);
  });

  it("lays out six labels per page and copes with names the PDF font can't draw", async () => {
    const machines = Array.from({ length: 7 }, (_, i) => ({
      name: i === 0 ? "Retroexcavadora con nombre larguísimo número ñ 🚜 que no cabe" : `Retro ${i}`,
      serial: i % 2 ? `SER-${i}` : null,
      token: `token-${i}`,
    }));
    const pdf = await labelSheet(machines, "https://app.example", { hint: "Escanea para reportar", orgName: "Alquileres Demo" });
    expect((await PDFDocument.load(pdf)).getPageCount()).toBe(2);
  });
});

describe("formatting and errors", () => {
  it("formats durations the way people say them", () => {
    expect([45 * 60_000, 3 * 3_600_000 + 20 * 60_000, 3 * 3_600_000, 54 * 3_600_000, 48 * 3_600_000].map(formatDuration)).toEqual([
      "45 min",
      "3 h 20 min",
      "3 h",
      "2 d 6 h",
      "2 d",
    ]);
  });

  it("explains the downtime constraints", () => {
    expect(dbErrorKey({ code: "23P01", message: 'conflicting key value violates exclusion constraint "downtime_no_overlap"' }).key).toBe(
      "downtimeOverlap",
    );
    expect(dbErrorKey({ code: "23505", message: 'duplicate key value violates unique constraint "downtime_one_open_per_machine"' }).key).toBe(
      "downtimeOpen",
    );
    expect(dbErrorKey({ code: "P0001", hint: "pin_taken", message: "x" }).key).toBe("pinTaken");
  });
});
