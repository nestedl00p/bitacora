// Writes apps/web/.env.local from the running local Supabase stack.
// Local keys are the stack's public development defaults, not secrets.
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";

const out = execSync("npx supabase status -o json", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const s = JSON.parse(out.slice(out.indexOf("{")));
const key = s.PUBLISHABLE_KEY ?? s.ANON_KEY;
if (!s.API_URL || !key) throw new Error("Local Supabase is not running: npm run db:start");

writeFileSync(
  "apps/web/.env.local",
  `NEXT_PUBLIC_SUPABASE_URL=${s.API_URL}\nNEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${key}\n`,
);
console.log("Wrote apps/web/.env.local");
