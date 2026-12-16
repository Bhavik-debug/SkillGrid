import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests cover the pure skill logic only (normalisation, matching,
// scoring). Nothing here touches the database or Next.js runtime.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["tests/integration/**", "node_modules/**"],
    environment: "node",
    // No database here. Without a value, Prisma would quietly use the one in .env.
    env: { LOG_LEVEL: process.env.LOG_LEVEL ?? "silent", DATABASE_URL: "postgresql://none:none@unit-tests-have-no-database.invalid/none" },
  },
});
