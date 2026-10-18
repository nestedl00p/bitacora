import "server-only";
import type { Database } from "@bitacora/db";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./env";

/**
 * Service-role client for the routes that have no signed-in user: the QR reporter (qr_*
 * functions, scoped by the machine's token and the staff PIN, and report photos), the WhatsApp
 * webhook (Meta-signed) and the scheduled jobs (CRON_SECRET), which work across orgs. It
 * bypasses RLS. Never use it for dashboard work.
 */
export function createAdminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set (npm run env:local)");
  return createClient<Database>(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
