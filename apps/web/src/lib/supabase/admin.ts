import "server-only";
import type { Database } from "@bitacora/db";
import { createClient } from "@supabase/supabase-js";
import { SUPABASE_URL } from "./env";

/**
 * Service-role client for the QR reporter's server route, which has no signed-in user. It
 * bypasses RLS, so it only calls the qr_* database functions (scoped by the machine's token
 * and the staff PIN) and uploads report photos. Never use it for dashboard work.
 */
export function createAdminClient() {
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set (npm run env:local)");
  return createClient<Database>(SUPABASE_URL, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
