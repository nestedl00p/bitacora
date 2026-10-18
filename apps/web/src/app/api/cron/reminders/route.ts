import { cronAuthorized } from "@/lib/cron";
import { type RunResult, runReminders } from "@/lib/reminders/run";
import { createAdminClient } from "@/lib/supabase/admin";

// The reminders job: hourly (vercel.json), for every org that sends WhatsApp. It queues
// customer reminders, owner alerts and the morning digest, and applies "no reply" rules. What
// it queues goes out with the next outbox run. Repeating a run queues nothing new.

export const maxDuration = 300;

export async function GET(request: Request) {
  if (!cronAuthorized(request)) return new Response("Unauthorized", { status: 401 });
  const db = createAdminClient();
  const { data: orgs, error } = await db.from("orgs").select("id, name, timezone").eq("whatsapp_enabled", true).order("id");
  if (error) return Response.json({ error: "could not load orgs" }, { status: 500 });

  const now = Date.now();
  const results: Record<string, RunResult | { error: string }> = {};
  // One org failing doesn't stop the others; it's retried next hour.
  for (const org of orgs) {
    try {
      results[org.id] = await runReminders(db, org, now);
    } catch (e) {
      console.error("reminders", org.id, e);
      results[org.id] = { error: e instanceof Error ? e.message : "failed" };
    }
  }
  const failed = Object.values(results).some((r) => "error" in r);
  return Response.json({ orgs: results }, { status: failed ? 500 : 200 });
}
