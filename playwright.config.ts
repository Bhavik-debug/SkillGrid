import { defineConfig, devices } from "@playwright/test";

import { BASE_URL, e2eDatabaseUrl } from "./tests/e2e/env";

// Browser tests against a production build: npm run test:e2e
process.env.DATABASE_URL = e2eDatabaseUrl();

export default defineConfig({
  testDir: "tests/e2e",
  // One database, and a story that builds on itself.
  workers: 1,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : [["list"]],
  use: { baseURL: BASE_URL, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "npx tsx tests/e2e/server.ts",
    url: `${BASE_URL}/api/v1/ready`,
    timeout: 300_000,
    reuseExistingServer: false,
    stdout: "pipe",
  },
});
