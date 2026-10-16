import { defineConfig } from "vitest/config";

// Unit tests for the app's pure logic (importer, parsing, billing input). No database.
export default defineConfig({
  test: { include: ["test/**/*.test.ts"] },
});
