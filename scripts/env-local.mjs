// Writes apps/web/.env.local from the running local Supabase stack.
// Local keys are the stack's public development defaults, not secrets.
import { execSync } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const out = execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const s = JSON.parse(out.slice(out.indexOf("{")));
const key = s.PUBLISHABLE_KEY ?? s.ANON_KEY;
const secret = s.SECRET_KEY ?? s.SERVICE_ROLE_KEY;
if (!s.API_URL || !key || !secret) throw new Error("Local Supabase is not running: npm run db:start");

// WhatsApp runs in dry-run mode locally: messages are logged by the outbox job, not sent. The
// webhook and cron secrets are fixed local values so scripts and tests can sign requests. The
// demo owner can open /admin/ia. Anything else already in the file (an ANTHROPIC_API_KEY for
// the agents) is kept.
const file = "apps/web/.env.local";
const values = {
  NEXT_PUBLIC_SUPABASE_URL: s.API_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key,
  SUPABASE_SECRET_KEY: secret,
  WHATSAPP_DRY_RUN: "1",
  WHATSAPP_APP_SECRET: "local-app-secret",
  WHATSAPP_VERIFY_TOKEN: "local-verify-token",
  CRON_SECRET: "local-cron-secret",
  ADMIN_EMAILS: "owner@demo.test",
};
const kept = existsSync(file)
  ? readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => line.trim() && !(line.split("=")[0] in values))
  : [];
writeFileSync(file, [...Object.entries(values).map(([k, v]) => `${k}=${v}`), ...kept].join("\n") + "\n");
console.log("Wrote apps/web/.env.local");
