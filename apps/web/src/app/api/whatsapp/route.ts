import { after } from "next/server";
import { enqueueWhatsAppAgent, runAgentJobs } from "@/lib/agents/whatsapp";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseWebhook, validSignature } from "@/lib/whatsapp/webhook";

// The WhatsApp webhook (Meta Cloud API). GET answers Meta's verification when the webhook is
// registered; POST receives customer messages and delivery statuses. Every POST must carry
// Meta's signature over the raw body. Replies are applied by public.whatsapp_reply, which
// ignores a message it has already seen, so Meta's retries are harmless. Anything else a member
// or customer writes (a field report, a question) is queued for an agent and run right after
// Meta gets its 200 (Phase 8).

// Room for the agent runs started after the response.
export const maxDuration = 120;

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
  const jobs: string[] = [];
  for (const m of messages) {
    const { data, error } = await db.rpc("whatsapp_reply", {
      p_message_id: m.id,
      p_from: m.from,
      p_payload: m.payload as string,
      p_text: m.text as string,
    });
    if (error) {
      console.error("whatsapp reply", error.message);
      return new Response("Retry", { status: 500 });
    }
    // Not an answer to a prompt or a dispute note. A retried webhook comes back as "duplicate",
    // and the job's own key on the message id keeps it from running twice either way.
    if ((data as { result?: string } | null)?.result === "ignored") {
      try {
        const job = await enqueueWhatsAppAgent(db, m);
        if (job) jobs.push(job);
      } catch (e) {
        console.error("whatsapp agent", e);
        return new Response("Retry", { status: 500 });
      }
    }
  }
  if (jobs.length) after(() => runAgentJobs(createAdminClient(), { ids: jobs }).catch((e) => console.error("agent jobs", e)));
  for (const s of statuses) {
    const { error } = await db.rpc("whatsapp_status", { p_message_id: s.id, p_status: s.status, p_at: s.at, p_error: s.error as string });
    if (error) {
      console.error("whatsapp status", error.message);
      return new Response("Retry", { status: 500 });
    }
  }
  return new Response("OK");
}
