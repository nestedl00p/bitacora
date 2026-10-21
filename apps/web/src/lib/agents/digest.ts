import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { acceptDigest, DigestSchema, digestInput, digestWriter, runStructured } from "@bitacora/agents";
import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Planned } from "../reminders/plan";
import { agentHost, aiConfigured } from "./host";

type Db = SupabaseClient<Database>;

/**
 * The owner copilot's morning digest: when the org runs the copilot, its digest lines become
 * one short paragraph, most urgent first. It goes out in the same approved template; if the
 * summary can't be made (cap reached, an error, too long), the plain lines go out as before.
 */
export async function summarizeDigest(db: Db, org: { id: string; timezone: string }, planned: Planned[]): Promise<void> {
  const digests = planned.filter((n) => n.template === "owner_digest");
  const items = digests[0]?.payload.items as string[] | undefined;
  if (!items?.length || !aiConfigured()) return;
  // The digest goes out once a day; a repeat run in the same morning finds its rows already queued.
  const { count } = await db.from("notifications").select("id", { count: "exact", head: true }).eq("org_id", org.id).in("dedupe_key", digests.map((d) => d.dedupe_key));
  if (count) return;
  try {
    const r = await runStructured({
      client: new Anthropic(),
      host: agentHost(db, { orgId: org.id, timezone: org.timezone, source: "job" }),
      agent: digestWriter,
      schema: DigestSchema,
      input: digestInput(items),
    });
    const summary = r.status === "done" ? acceptDigest(r.output.summary) : null;
    if (summary) for (const d of digests) d.payload = { ...d.payload, items: [summary] };
  } catch (e) {
    console.error("digest summary", org.id, e);
  }
}
