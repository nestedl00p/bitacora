import { submitReviewBatch } from "@/lib/agents/review";
import { cronAuthorized } from "@/lib/cron";
import { createAdminClient } from "@/lib/supabase/admin";

// The billing reviewer's batch (vercel.json, hourly): every draft billing run without a review
// of its current numbers goes to the Message Batches API; /api/cron/agents collects the results.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  if (!process.env.ANTHROPIC_API_KEY) return Response.json({ error: "ANTHROPIC_API_KEY is not set" }, { status: 503 });
  try {
    return Response.json(await submitReviewBatch(createAdminClient()));
  } catch (e) {
    console.error("reviews", e);
    return Response.json({ error: "reviews job failed" }, { status: 500 });
  }
}
