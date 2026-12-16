// Structured JSON logger. One line per event so logs are greppable locally
// and parseable by any log pipeline (Vercel, Docker, Loki...). No dependency:
// pino would be faster, but log volume here is tiny and this keeps the
// edge/serverless bundle free of worker threads.

import { currentContext } from "@/lib/server/request-context";

type Level = "debug" | "info" | "warn" | "error";
const ORDER: Record<Level | "silent", number> = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

function threshold(): number {
  const env = (process.env.LOG_LEVEL ?? "").toLowerCase() as Level | "silent";
  if (env in ORDER) return ORDER[env];
  return process.env.NODE_ENV === "test" ? ORDER.warn : ORDER.info;
}

function serialiseError(err: unknown): unknown {
  if (err instanceof Error) {
    return { name: err.name, message: err.message, stack: err.stack?.split("\n").slice(0, 6).join("\n") };
  }
  return err;
}

export type Logger = {
  [L in Level]: (msg: string, fields?: Record<string, unknown>) => void;
} & { child: (fields: Record<string, unknown>) => Logger };

function make(base: Record<string, unknown>): Logger {
  const emit = (level: Level, msg: string, fields: Record<string, unknown> = {}) => {
    if (ORDER[level] < threshold()) return;
    const record: Record<string, unknown> = { ts: new Date().toISOString(), level, msg, ...currentContext(), ...base };
    for (const [k, v] of Object.entries(fields)) record[k] = k === "err" || v instanceof Error ? serialiseError(v) : v;
    const line = JSON.stringify(record);
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  };
  return {
    debug: (m, f) => emit("debug", m, f),
    info: (m, f) => emit("info", m, f),
    warn: (m, f) => emit("warn", m, f),
    error: (m, f) => emit("error", m, f),
    child: (fields) => make({ ...base, ...fields }),
  };
}

export const logger = make({ service: "skillgrid" });
