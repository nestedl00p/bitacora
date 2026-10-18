import { createAdminClient } from "@/lib/supabase/admin";
import { parseWebhook, validSignature } from "@/lib/whatsapp/webhook";

// The WhatsApp webhook (Meta Cloud API). GET answers Meta's verification when the webhook is
// registered; POST receives customer messages and delivery statuses. Every POST must carry
// Meta's signature over the raw body. Replies are applied by public.whatsapp_reply, which
// ignores a message it has already seen, so Meta's retries are harmless.

export async function GET(request: Request) {
  const url = new URL(request.url);
  const token = process.env.WHATSAPP_VERIFY_TOKEN;
  if (url.searchParams.get("hub.mode") === "subscribe" && token && url.searchParams.get("hub.verify_token") === token) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { headers: { "Content-Type": "text/plain" } });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  const raw = await request.text();
  if (!validSignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET ?? "")) {
    return new Response("Invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }

  const { messages, statuses } = parseWebhook(body);
  const db = createAdminClient();
  // A database error answers 500 so Meta sends the webhook again later.
  for (const m of messages) {
    const { error } = await db.rpc("whatsapp_reply", {
      p_message_id: m.id,
      p_from: m.from,
      p_payload: m.payload as string,
      p_text: m.text as string,
    });
    if (error) {
      console.error("whatsapp reply", error.message);
      return new Response("Retry", { status: 500 });
    }
  }
  for (const s of statuses) {
    const { error } = await db.rpc("whatsapp_status", { p_message_id: s.id, p_status: s.status, p_at: s.at, p_error: s.error as string });
    if (error) {
      console.error("whatsapp status", error.message);
      return new Response("Retry", { status: 500 });
    }
  }
  return new Response("OK");
}
