import { runAgentJobs } from "@/lib/agents/whatsapp";
import { collectReviewBatches } from "@/lib/agents/review";
import { cronAuthorized } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";

// Agent work that runs in the background (vercel.json, every minute): WhatsApp messages whose
// agent run didn't finish right after the webhook (or failed and is due for a retry), and
// billing-review batches that have ended.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 503 });
  const db = createAdminClient();
  try {
    const jobs = await runAgentJobs(db, { limit: 20 });
    const reviews = await collectReviewBatches(db);
    return Response.json({ jobs, reviews });
  } catch (e) {
    console.error("agents", e);
    return Response.json({ error: "agents job failed" }, { status: 500 });
  }
}
