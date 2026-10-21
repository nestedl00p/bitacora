import { createHmac, timingSafeEqual } from "node:crypto";

// What Meta posts to the webhook: customer messages and delivery statuses for what we sent.
// https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples

/** Meta signs every webhook with the app secret: X-Hub-Signature-256: sha256=<hex HMAC of the raw body>. */
export function validSignature(rawBody: string, header: string | null, appSecret: string): boolean {
  const m = header?.match(/^sha256=([0-9a-f]{64})$/i);
  if (!m || !appSecret) return false;
  const expected = createHmac("sha256", appSecret).update(rawBody, "utf8").digest();
  return timingSafeEqual(expected, Buffer.from(m[1]!, "hex"));
}

export interface InboundMessage {
  /** WhatsApp message id; Meta resends a webhook until it gets a 200, so this is the idempotency key. */
  id: string;
  /** Sender in E.164. */
  from: string;
  /** A quick-reply button's payload, when a button was pressed. */
  payload: string | null;
  /** The text the customer typed, or a photo's caption. */
  text: string | null;
  /** A photo or voice note; the media id is downloaded with the Cloud API token. */
  media: { kind: "image" | "audio"; id: string; mimeType: string | null } | null;
}

export interface InboundStatus {
  id: string;
  status: "sent" | "delivered" | "read" | "failed";
  at: string;
  error: string | null;
}

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

const toE164 = (waId: string) => (waId.startsWith("+") ? waId : `+${waId}`);
const fromUnix = (ts: unknown) => {
  const n = Number(ts);
  return new Date(Number.isFinite(n) && n > 0 ? n * 1000 : Date.now()).toISOString();
};

/** The messages and statuses in a webhook body. Anything it doesn't understand is skipped. */
export function parseWebhook(body: unknown): { messages: InboundMessage[]; statuses: InboundStatus[] } {
  const messages: InboundMessage[] = [];
  const statuses: InboundStatus[] = [];
  for (const entry of arr(obj(body).entry)) {
    for (const change of arr(obj(entry).changes)) {
      if (obj(change).field !== "messages") continue;
      const value = obj(obj(change).value);

      for (const raw of arr(value.messages)) {
        const m = obj(raw);
        const id = str(m.id);
        const from = str(m.from);
        if (!id || !from) continue;
        let payload: string | null = null;
        let text: string | null = null;
        let media: InboundMessage["media"] = null;
        if (m.type === "button") {
          // A quick-reply button on a template message.
          payload = str(obj(m.button).payload);
        } else if (m.type === "interactive") {
          const reply = obj(obj(m.interactive).button_reply);
          payload = str(reply.id);
        } else if (m.type === "text") {
          text = str(obj(m.text).body);
        } else if (m.type === "image" || m.type === "audio") {
          const file = obj(m[m.type]);
          const mediaId = str(file.id);
          if (mediaId) media = { kind: m.type, id: mediaId, mimeType: str(file.mime_type) };
          text = str(file.caption);
        }
        messages.push({ id, from: toE164(from), payload, text, media });
      }

      for (const raw of arr(value.statuses)) {
        const s = obj(raw);
        const id = str(s.id);
        const status = s.status;
        if (!id || (status !== "sent" && status !== "delivered" && status !== "read" && status !== "failed")) continue;
        const err = obj(arr(s.errors)[0]);
        const detail = str(obj(err.error_data).details) ?? str(err.message) ?? str(err.title);
        statuses.push({
          id,
          status,
          at: fromUnix(s.timestamp),
          error: status === "failed" ? [err.code, detail].filter((x) => x !== undefined && x !== null).join(": ") || "failed" : null,
        });
      }
    }
  }
  return { messages, statuses };
}
