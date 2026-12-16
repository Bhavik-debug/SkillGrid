// Where the browser tests run. Their own database on your local server, so
// they can empty it: skillgrid_e2e unless E2E_DATABASE_URL says otherwise.
import { existsSync } from "node:fs";

import { assertLocalDatabase } from "../../scripts/local-db";

export const PORT = Number(process.env.E2E_PORT || 3200);
export const GITHUB_PORT = PORT + 1;
export const BASE_URL = `http://localhost:${PORT}`;
export const DIST = ".next-e2e";
export const CRON_SECRET = "e2e-cron-secret";

export function e2eDatabaseUrl(): string {
  if (!process.env.E2E_DATABASE_URL && !process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
  let url = process.env.E2E_DATABASE_URL;
  if (!url) {
    const own = new URL(process.env.DATABASE_URL ?? "");
    own.pathname = "/skillgrid_e2e";
    url = own.toString();
  }
  const name = assertLocalDatabase(url, undefined);
  if (!/e2e/i.test(name)) throw new Error(`The browser tests empty their database, so its name must contain "e2e" (got "${name}").`);
  return url;
}
