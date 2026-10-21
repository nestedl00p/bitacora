import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// The app's server code against the local Supabase stack (npm run test:db). Needs the stack running.
export default defineConfig({
  resolve: {
    alias: {
      "server-only": fileURLToPath(new URL("./test-db/server-only.ts", import.meta.url)),
      "@/": fileURLToPath(new URL("./src/", import.meta.url)),
    },
  },
  test: { include: ["test-db/**/*.test.ts"], fileParallelism: false, testTimeout: 30_000 },
});
