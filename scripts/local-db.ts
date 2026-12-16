// Guard for scripts that write synthetic data: local databases only, never production.

import { existsSync } from "node:fs";

/** Reads .env unless DATABASE_URL is already set. */
export function loadEnv(): void {
  if (!process.env.DATABASE_URL && existsSync(".env")) process.loadEnvFile(".env");
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Throws unless DATABASE_URL points at this machine. Returns the database name. */
export function assertLocalDatabase(raw = process.env.DATABASE_URL, nodeEnv: string | undefined = process.env.NODE_ENV): string {
  if (nodeEnv === "production") throw new Error("Refusing to write demo data with NODE_ENV=production.");
  let url: URL;
  try {
    url = new URL(raw ?? "");
  } catch {
    throw new Error("DATABASE_URL is not set or isn't a URL.");
  }
  if (!LOCAL_HOSTS.has(url.hostname)) throw new Error(`Refusing to write demo data to ${url.hostname}: only local databases are allowed.`);
  return decodeURIComponent(url.pathname.slice(1));
}
