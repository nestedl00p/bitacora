import { getTranslations } from "next-intl/server";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/phone";
import { RenderError, render } from "@/lib/whatsapp/templates";
import { Badge, type Tone } from "./ui";

export interface MessageSummary {
  id: string;
  template: string;
  to: string;
  payload: unknown;
  status: "queued" | "sending" | "sent" | "failed" | "cancelled";
  created_at: string;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  replied_at: string | null;
  last_error: string | null;
}

/** Columns MessageSummary needs, for .select(). */
export const MESSAGE_COLUMNS = "id, template, to, payload, status, created_at, sent_at, delivered_at, read_at, replied_at, last_error";

const TONE: Record<string, Tone> = {
  queued: "neutral",
  sending: "neutral",
  sent: "info",
  delivered: "info",
  read: "good",
  replied: "good",
  failed: "bad",
  cancelled: "neutral",
};

/** The furthest a message got: replied beats read beats delivered beats the outbox status. */
function state(m: MessageSummary): string {
  if (m.status === "failed" || m.status === "cancelled") return m.status;
  if (m.replied_at) return "replied";
  if (m.read_at) return "read";
  if (m.delivered_at) return "delivered";
  return m.status;
}

/** WhatsApp messages from the outbox, newest first, with the text each one says. */
export async function MessageList({ messages, timezone, appUrl }: { messages: MessageSummary[]; timezone: string; appUrl: string }) {
  const t = await getTranslations("whatsapp");
  return (
    <ul className="divide-y divide-border">
      {messages.map((m) => {
        let preview: string | null = null;
        try {
          preview = render(m, { appUrl }).preview;
        } catch (e) {
          if (!(e instanceof RenderError)) throw e;
        }
        const s = state(m);
        return (
          <li key={m.id} className="space-y-1 py-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold">
                {t.has(`labels.${m.template}`) ? t(`labels.${m.template}`) : m.template}{" "}
                <span className="font-normal text-muted">· {formatPhone(m.to)}</span>
              </span>
              <Badge tone={TONE[s]}>{t(`statuses.${s}`)}</Badge>
            </div>
            <p className="text-xs text-muted">{formatDateTime(m.sent_at ?? m.created_at, timezone)}</p>
            {preview && <p className="text-muted">{preview}</p>}
            {m.last_error && s === "failed" && <p className="text-xs font-medium text-bad">{m.last_error}</p>}
          </li>
        );
      })}
    </ul>
  );
}
