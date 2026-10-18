import { cronAuthorized, publicUrl } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";
import { drainOutbox } from "@/lib/whatsapp/outbox";
import { senderFromEnv } from "@/lib/whatsapp/sender";

// Sends what's in the outbox. Scheduled every minute (vercel.json); safe to run concurrently,
// since each message is leased by the run that claimed it.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const sender = senderFromEnv();
  // No credentials and no dry run: leave everything queued rather than pretending to send.
  if (!sender) return Response.json({ error: "WhatsApp is not configured" }, { status: 503 });
  try {
    const result = await drainOutbox(createAdminClient(), sender, { appUrl: publicUrl(request) });
    return Response.json({ mode: sender.mode, ...result });
  } catch (e) {
    console.error("outbox", e);
    return Response.json({ error: "outbox failed" }, { status: 500 });
  }
}
