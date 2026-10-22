import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { retryDelayMs } from "../src/lib/whatsapp/outbox";
import { dryRunSender, metaRequestBody, metaResult, senderFromEnv } from "../src/lib/whatsapp/sender";
import { META_TEMPLATES, RenderError, param, render } from "../src/lib/whatsapp/templates";
import { parseWebhook, validSignature } from "../src/lib/whatsapp/webhook";

const TZ = "America/El_Salvador";
const ctx = { appUrl: "https://app.test" };
const downtime = {
  event_id: "ev-1",
  org: "Alquileres Demo",
  timezone: TZ,
  machine: "Retro 3",
  customer: "Constructora El Roble",
  started_at: "2026-10-12T15:30:00Z", // 09:30 local
  ended_at: "2026-10-14T22:00:00Z", // 16:00 local
  reason_code: "repair",
};

describe("templates", () => {
  it("asks about an opened event, with Confirmar / No estoy de acuerdo buttons that name the prompt", () => {
    const msg = render({ id: "n-1", template: "downtime_opened", payload: { ...downtime, ended_at: null } }, ctx);
    expect(msg).toMatchObject({
      kind: "template",
      name: "bitacora_paro_inicio",
      params: ["Constructora El Roble", "Alquileres Demo", "Retro 3", "12 oct, 09:30", "Reparación"],
      buttonPayloads: ["dt:n-1:c", "dt:n-1:d"],
    });
    expect(msg.preview).toBe(
      "Hola, Constructora El Roble. Alquileres Demo registró que la máquina Retro 3 se detuvo el 12 oct, 09:30. Causa: Reparación. ¿Está de acuerdo con este registro?",
    );
  });

  it("gives the total downtime when an event closes", () => {
    const msg = render({ id: "n-2", template: "downtime_closed", payload: downtime }, ctx);
    expect(msg.kind === "template" && msg.params).toEqual([
      "Constructora El Roble",
      "Retro 3",
      "Alquileres Demo",
      "14 oct, 16:00",
      "12 oct, 09:30",
      "2 d 6 h",
      "Reparación",
    ]);
  });

  it("says a corrected open event is still stopped", () => {
    const msg = render({ id: "n-3", template: "downtime_corrected", payload: { ...downtime, ended_at: null } }, ctx);
    expect(msg.preview).toContain("hasta ahora (sigue detenida)");
  });

  it("formats overdue payments in dollars with the due date", () => {
    const msg = render(
      {
        id: "n-4",
        template: "payment_overdue",
        payload: {
          org: "Alquileres Demo",
          timezone: TZ,
          customer: "Ing. Martínez",
          amount_cents: 47550,
          due_on: "2026-11-08",
          period_start: "2026-10-01T06:00:00Z",
          period_end: "2026-11-01T06:00:00Z",
          reference: null,
        },
      },
      ctx,
    );
    expect(msg.preview).toBe(
      "Hola, Ing. Martínez. Le recordamos que el cobro de Alquileres Demo por el alquiler del 1 oct 2026 al 31 oct 2026 venció el 8 nov 2026. Saldo pendiente: $475.50. Si ya realizó el pago, por favor ignore este mensaje.",
    );
  });

  it("links owner alerts to the page that needs attention", () => {
    const dispute = render(
      {
        id: "n-5",
        template: "owner_alert",
        payload: { kind: "dispute", org: "Alquileres Demo", timezone: TZ, event_id: "ev-1", machine: "Retro 3", customer: "El Roble", started_at: downtime.started_at, ended_at: null },
      },
      ctx,
    );
    expect(dispute.kind === "template" && dispute.params).toEqual([
      "Alquileres Demo",
      "El Roble no está de acuerdo con el paro de Retro 3 (12 oct, 09:30 – en curso)",
      "https://app.test/paros/ev-1",
    ]);
    const service = render(
      {
        id: "n-6",
        template: "owner_alert",
        payload: { kind: "maintenance_overdue", org: "A", machine_id: "m-1", machine: "Retro 1", schedule: "Servicio 250 h", overdue_hours: 12, hour_meter: 4282 },
      },
      ctx,
    );
    expect(service.preview).toContain("Retro 1 pasó su Servicio 250 h por 12 h (horómetro: 4,282 h)");
    expect(service.preview).toContain("https://app.test/flota/m-1");
  });

  it("answers within the customer's 24-hour window as plain text", () => {
    expect(render({ id: "n-7", template: "reply_disputed", payload: { org: "Alquileres Demo" } }, ctx)).toMatchObject({
      kind: "text",
      body: expect.stringContaining("se lo pasaremos a Alquileres Demo"),
    });
  });

  it("sends an agent's answer as plain text, and tells the owner a customer needs an answer", () => {
    expect(render({ id: "n-8", template: "agent_reply", payload: { body: "Anotado: Retro 3 detenida." } }, ctx)).toMatchObject({
      kind: "text",
      body: "Anotado: Retro 3 detenida.",
    });
    expect(() => render({ id: "n-9", template: "agent_reply", payload: {} }, ctx)).toThrow(RenderError);
    const handoff = render(
      {
        id: "n-10",
        template: "owner_alert",
        payload: { kind: "handoff", draft_id: "d-1", customer: "Constructora El Roble", question: "Quiere extender la retro", org: "Alquileres Demo", timezone: "America/El_Salvador" },
      },
      ctx,
    );
    expect(handoff.preview).toContain('Constructora El Roble escribió y necesita respuesta: "Quiere extender la retro"');
    expect(handoff.preview).toContain("https://app.test/atencion");
  });

  it("never prints a double period after a time", () => {
    for (const template of ["downtime_opened", "downtime_closed", "downtime_corrected", "downtime_reminder"]) {
      expect(render({ id: "n", template, payload: { ...downtime, started_at: "2026-10-12T20:30:00Z" } }, ctx).preview).not.toContain("..");
    }
  });

  it("refuses rows it can never send", () => {
    expect(() => render({ id: "x", template: "nope", payload: {} }, ctx)).toThrow(RenderError);
    expect(() => render({ id: "x", template: "downtime_opened", payload: { org: "A" } }, ctx)).toThrow(RenderError);
    expect(() => render({ id: "x", template: "downtime_closed", payload: { ...downtime, ended_at: null } }, ctx)).toThrow(RenderError);
  });

  it("keeps parameters inside Meta's rules", () => {
    expect(param("  línea 1\n\tlínea 2     fin ")).toBe("línea 1 línea 2 fin");
    expect(param("   ")).toBe("—");
    expect(param("x".repeat(400))).toHaveLength(300);
  });

  it("never starts or ends a template body with a variable (Meta rejects those)", () => {
    for (const t of Object.values(META_TEMPLATES)) {
      expect(t.body).not.toMatch(/^\{\{|\}\}$/);
      expect(t.example).toHaveLength(t.body.match(/\{\{\d+\}\}/g)!.length);
      expect(t.name).toMatch(/^[a-z0-9_]+$/);
    }
  });
});

describe("sender", () => {
  const msg = render({ id: "n-1", template: "downtime_opened", payload: { ...downtime, ended_at: null } }, ctx);

  it("builds the Cloud API template request", () => {
    expect(metaRequestBody("+50370000001", msg)).toEqual({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "50370000001",
      type: "template",
      template: {
        name: "bitacora_paro_inicio",
        language: { code: "es" },
        components: [
          { type: "body", parameters: (msg.kind === "template" ? msg.params : []).map((text) => ({ type: "text", text })) },
          { type: "button", sub_type: "quick_reply", index: "0", parameters: [{ type: "payload", payload: "dt:n-1:c" }] },
          { type: "button", sub_type: "quick_reply", index: "1", parameters: [{ type: "payload", payload: "dt:n-1:d" }] },
        ],
      },
    });
  });

  it("retries rate limits and outages, not bad requests", () => {
    expect(metaResult(200, { messages: [{ id: "wamid.1" }] })).toEqual({ ok: true, id: "wamid.1" });
    expect(metaResult(400, { error: { code: 131026, message: "Message undeliverable" } })).toEqual({
      ok: false,
      retry: false,
      error: "131026: Message undeliverable",
    });
    expect(metaResult(400, { error: { code: 130429, message: "Rate limit hit" } })).toMatchObject({ ok: false, retry: true });
    expect(metaResult(503, null)).toMatchObject({ ok: false, retry: true });
  });

  it("only sends for real with credentials, and only pretends when asked to", async () => {
    expect(senderFromEnv({})).toBeNull();
    expect(senderFromEnv({ WHATSAPP_DRY_RUN: "1" })?.mode).toBe("dry_run");
    expect(senderFromEnv({ WHATSAPP_DRY_RUN: "1", WHATSAPP_TOKEN: "t", WHATSAPP_PHONE_NUMBER_ID: "1" })?.mode).toBe("meta");
    const lines: string[] = [];
    const sent = await dryRunSender((l) => lines.push(l)).send("+50370000001", msg);
    expect(sent.ok).toBe(true);
    expect(lines[0]).toContain("bitacora_paro_inicio");
  });

  it("backs off between retries", () => {
    expect([1, 2, 3, 4, 9].map(retryDelayMs)).toEqual([60_000, 300_000, 1_800_000, 7_200_000, 7_200_000]);
  });
});

describe("webhook", () => {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "waba",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: "1" },
              contacts: [{ wa_id: "50370000001" }],
              messages: [
                { from: "50370000001", id: "wamid.a", timestamp: "1760000000", type: "button", button: { payload: "dt:n-1:c", text: "Confirmar" } },
                { from: "50370000001", id: "wamid.b", type: "text", text: { body: "Paró a las 11" } },
                { from: "50370000001", id: "wamid.c", type: "interactive", interactive: { type: "button_reply", button_reply: { id: "dt:n-1:d", title: "No" } } },
                { from: "50370000001", id: "wamid.d", type: "image", image: { id: "media", mime_type: "image/jpeg", caption: "inicio 4520" } },
                { from: "50370000001", id: "wamid.e", type: "audio", audio: { id: "voice", mime_type: "audio/ogg" } },
                { from: "50370000001", id: "wamid.f", type: "sticker", sticker: { id: "s" } },
              ],
              statuses: [
                { id: "wamid.out1", status: "read", timestamp: "1760000100", recipient_id: "50370000001" },
                { id: "wamid.out2", status: "failed", timestamp: "1760000100", errors: [{ code: 131026, title: "Undeliverable", error_data: { details: "Not on WhatsApp" } }] },
                { id: "wamid.out3", status: "deleted" },
              ],
            },
          },
        ],
      },
    ],
  });

  it("checks Meta's signature over the raw body", () => {
    const sig = `sha256=${createHmac("sha256", "secret").update(body).digest("hex")}`;
    expect(validSignature(body, sig, "secret")).toBe(true);
    expect(validSignature(`${body} `, sig, "secret")).toBe(false);
    expect(validSignature(body, sig, "other")).toBe(false);
    expect(validSignature(body, null, "secret")).toBe(false);
    expect(validSignature(body, sig, "")).toBe(false);
  });

  it("reads button presses, text, photos, voice notes and statuses", () => {
    const { messages, statuses } = parseWebhook(JSON.parse(body));
    expect(messages).toEqual([
      { id: "wamid.a", from: "+50370000001", payload: "dt:n-1:c", text: null, media: null },
      { id: "wamid.b", from: "+50370000001", payload: null, text: "Paró a las 11", media: null },
      { id: "wamid.c", from: "+50370000001", payload: "dt:n-1:d", text: null, media: null },
      { id: "wamid.d", from: "+50370000001", payload: null, text: "inicio 4520", media: { kind: "image", id: "media", mimeType: "image/jpeg" } },
      { id: "wamid.e", from: "+50370000001", payload: null, text: null, media: { kind: "audio", id: "voice", mimeType: "audio/ogg" } },
      { id: "wamid.f", from: "+50370000001", payload: null, text: null, media: null },
    ]);
    expect(statuses).toEqual([
      { id: "wamid.out1", status: "read", at: new Date(1_760_000_100_000).toISOString(), error: null },
      { id: "wamid.out2", status: "failed", at: new Date(1_760_000_100_000).toISOString(), error: "131026: Not on WhatsApp" },
    ]);
  });

  it("skips anything it doesn't understand", () => {
    expect(parseWebhook(null)).toEqual({ messages: [], statuses: [] });
    expect(parseWebhook({ entry: [{ changes: [{ field: "account_update", value: {} }] }] })).toEqual({ messages: [], statuses: [] });
  });
});
