import { LANGUAGE, type Outbound } from "./templates";

// Sends one message through the WhatsApp Business Platform (Meta Cloud API), or logs it in
// dry-run mode. Only the outbox job calls this.

export type SendResult = { ok: true; id: string } | { ok: false; retry: boolean; error: string };

export interface Sender {
  mode: "meta" | "dry_run";
  send(to: string, msg: Outbound): Promise<SendResult>;
}

export interface MetaConfig {
  token: string;
  phoneNumberId: string;
  apiVersion: string;
  language: string;
}

/**
 * Meta error codes worth retrying unchanged: rate limits and temporary outages. Anything else
 * (bad number, unapproved template, outside the 24-hour window…) won't fix itself.
 */
const RETRYABLE = new Set([1, 2, 4, 17, 341, 80007, 130429, 131000, 131016, 131048, 131056, 133004]);

/** The Cloud API request body for a message to an E.164 number. */
export function metaRequestBody(to: string, msg: Outbound, language = LANGUAGE): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", to: to.replace(/^\+/, "") };
  if (msg.kind === "text") return { ...base, type: "text", text: { body: msg.body, preview_url: false } };
  const components: Record<string, unknown>[] = [];
  if (msg.params.length > 0) components.push({ type: "body", parameters: msg.params.map((text) => ({ type: "text", text })) });
  msg.buttonPayloads.forEach((payload, i) =>
    components.push({ type: "button", sub_type: "quick_reply", index: String(i), parameters: [{ type: "payload", payload }] }),
  );
  return { ...base, type: "template", template: { name: msg.name, language: { code: language }, components } };
}

/** Reads a Cloud API response into a send result. */
export function metaResult(status: number, body: unknown): SendResult {
  const b = (body ?? {}) as { messages?: { id?: string }[]; error?: { code?: number; message?: string; error_data?: { details?: string } } };
  const id = b.messages?.[0]?.id;
  if (status >= 200 && status < 300 && id) return { ok: true, id };
  const code = b.error?.code;
  const detail = b.error?.error_data?.details ?? b.error?.message ?? `HTTP ${status}`;
  return {
    ok: false,
    retry: status === 429 || status >= 500 || (code !== undefined && RETRYABLE.has(code)),
    error: code !== undefined ? `${code}: ${detail}` : detail,
  };
}

export function metaSender(config: MetaConfig, fetchImpl: typeof fetch = fetch): Sender {
  const url = `https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`;
  return {
    mode: "meta",
    async send(to, msg) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
          body: JSON.stringify(metaRequestBody(to, msg, config.language)),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (e) {
        return { ok: false, retry: true, error: e instanceof Error ? e.message : "network error" };
      }
      const body = await response.json().catch(() => null);
      return metaResult(response.status, body);
    },
  };
}

/** Logs instead of sending, for local development and demos. Every message "succeeds". */
export function dryRunSender(log: (line: string) => void = console.info): Sender {
  return {
    mode: "dry_run",
    async send(to, msg) {
      const buttons = msg.kind === "template" && msg.buttonPayloads.length ? ` [${msg.buttonPayloads.join(" | ")}]` : "";
      log(`[whatsapp dry-run] → ${to} (${msg.kind === "template" ? msg.name : "text"}): ${msg.preview}${buttons}`);
      return { ok: true, id: `dryrun.${crypto.randomUUID()}` };
    },
  };
}

/** How this deployment sends, for the settings page: the same rule as senderFromEnv. */
export function senderMode(env: Record<string, string | undefined> = process.env): Sender["mode"] | "off" {
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) return "meta";
  return env.WHATSAPP_DRY_RUN === "1" ? "dry_run" : "off";
}

/**
 * The sender the environment asks for: Meta when the token and phone number id are set,
 * dry run with WHATSAPP_DRY_RUN=1, otherwise none (the outbox waits).
 */
export function senderFromEnv(env: Record<string, string | undefined> = process.env): Sender | null {
  if (env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID) {
    return metaSender({
      token: env.WHATSAPP_TOKEN,
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      apiVersion: env.WHATSAPP_API_VERSION || "v24.0",
      language: env.WHATSAPP_TEMPLATE_LANGUAGE || LANGUAGE,
    });
  }
  if (env.WHATSAPP_DRY_RUN === "1") return dryRunSender();
  return null;
}
