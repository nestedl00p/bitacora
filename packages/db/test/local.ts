import { execSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/index";

const repoRoot = fileURLToPath(new URL("../../..", import.meta.url));

/** URL and public key of the local stack, read from `supabase status`. */
function localStack(): { url: string; key: string } {
  const out = execSync("npx supabase status -o json", { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const s = JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
  const url = s.API_URL;
  const key = s.PUBLISHABLE_KEY ?? s.ANON_KEY;
  if (!url || !key) throw new Error("Local Supabase is not running: npx supabase start");
  return { url, key };
}

const stack = localStack();

/** Seeded test password (supabase/seed.sql) — local stack only. */
const SEED_PASSWORD = "demo-password-123";

export const ORG_A = "a1000000-0000-4000-a000-000000000001";
export const ORG_B = "b1000000-0000-4000-a000-000000000001";

export async function signIn(email: string): Promise<SupabaseClient<Database>> {
  const client = createClient<Database>(stack.url, stack.key, { auth: { persistSession: false } });
  const { error } = await client.auth.signInWithPassword({ email, password: SEED_PASSWORD });
  if (error) throw error;
  return client;
}

export const anonClient = () => createClient<Database>(stack.url, stack.key, { auth: { persistSession: false } });

/** Service-role client, as the QR reporter's server route uses it. Local stack only. */
export function serviceClient(): SupabaseClient<Database> {
  const out = execSync("npx supabase status -o json", { cwd: repoRoot, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  const s = JSON.parse(out.slice(out.indexOf("{"))) as Record<string, string>;
  return createClient<Database>(stack.url, s.SECRET_KEY ?? s.SERVICE_ROLE_KEY!, { auth: { persistSession: false } });
}

/** Seeded QR reporter PIN of staff@demo.test (supabase/seed.sql). */
export const STAFF_PIN = "2580";
