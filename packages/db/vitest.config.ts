import { defineConfig } from "vitest/config";

// Integration tests: need the local stack (`npx supabase start`).
export default defineConfig({
  test: { include: ["test/**/*.test.ts"], testTimeout: 30_000 },
});
