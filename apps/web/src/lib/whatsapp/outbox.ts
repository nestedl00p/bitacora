import type { Database } from "@bitacora/db";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Sender } from "./sender";
import { RenderError, render } from "./templates";

// Drains the outbox: claims due messages (public.claim_notifications leases them for 10
// minutes), sends each one and records what happened. Temporary failures go back in the queue
// with a growing delay; after MAX_ATTEMPTS, or on an error that won't fix itself, the message
// is marked failed and shows up on the WhatsApp settings page.

type Db = SupabaseClient<Database>;

export const MAX_ATTEMPTS = 5;
/** Per run: at 10 s per send at worst, a batch finishes well inside its 10-minute lease. */
export const BATCH = 25;

const DELAYS_MS = [60_000, 5 * 60_000, 30 * 60_000, 2 * 3_600_000];

/** How long to wait before retrying after the given (1-based) attempt failed. */
export const retryDelayMs = (attempts: number): number => DELAYS_MS[Math.min(Math.max(attempts, 1), DELAYS_MS.length) - 1]!;

export interface DrainResult {
  sent: number;
  retried: number;
  failed: number;
  cancelled: number;
}

export async function drainOutbox(db: Db, sender: Sender, opts: { appUrl: string; limit?: number }): Promise<DrainResult> {
  const result: DrainResult = { sent: 0, retried: 0, failed: 0, cancelled: 0 };
  const { data: claimed, error } = await db.rpc("claim_notifications", { p_limit: opts.limit ?? BATCH });
  if (error) throw new Error(error.message);
  if (!claimed?.length) return result;

  const orgIds = [...new Set(claimed.map((n) => n.org_id))];
  const { data: orgs, error: orgError } = await db.from("orgs").select("id, whatsapp_enabled").in("id", orgIds);
  if (orgError) throw new Error(orgError.message);
  const enabled = new Set(orgs.filter((o) => o.whatsapp_enabled).map((o) => o.id));

  const finish = (id: string, patch: Database["public"]["Tables"]["notifications"]["Update"]) =>
    db.from("notifications").update(patch).eq("id", id).eq("status", "sending");

  for (const n of claimed) {
    // The org may have turned WhatsApp off after the message was queued.
    if (n.channel !== "whatsapp" || !enabled.has(n.org_id)) {
      await finish(n.id, { status: "cancelled", last_error: n.channel !== "whatsapp" ? "channel not supported" : "WhatsApp is off for this org" });
      result.cancelled++;
      continue;
    }

    let outcome;
    try {
      outcome = await sender.send(n.to, render(n, { appUrl: opts.appUrl }));
    } catch (e) {
      // A message that can't be rendered never will be; anything else is worth another try.
      outcome = { ok: false as const, retry: !(e instanceof RenderError), error: e instanceof Error ? e.message : String(e) };
    }

    if (outcome.ok) {
      await finish(n.id, { status: "sent", sent_at: new Date().toISOString(), provider_message_id: outcome.id, last_error: null });
      result.sent++;
    } else if (outcome.retry && n.attempts < MAX_ATTEMPTS) {
      await finish(n.id, {
        status: "queued",
        send_after: new Date(Date.now() + retryDelayMs(n.attempts)).toISOString(),
        last_error: outcome.error,
      });
      result.retried++;
    } else {
      await finish(n.id, { status: "failed", last_error: outcome.error });
      result.failed++;
    }
  }
  return result;
}
