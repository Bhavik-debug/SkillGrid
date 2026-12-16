// Wrapper for server actions: the counterpart of route() in lib/server/api.ts.
// Each call gets a request id, one structured log line, and one way to fail:
//   { ok: false, code, error, requestId }
// Expected failures keep their own message. Anything unexpected is logged in
// full and shown to the user as a generic message that quotes the reference,
// so a report ("ref 3f2a9c1b") leads straight to the log line.

import { randomUUID } from "node:crypto";

import { unstable_rethrow } from "next/navigation";

import { AppError, type ErrorCode } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { runWithContext, setContextUser, shortRef } from "@/lib/server/request-context";

export type ActionFailure = { ok: false; code: ErrorCode; error: string; requestId: string };
export type ActionResult<T extends object = object> = ({ ok: true } & T) | ActionFailure;

export const newRequestId = () => randomUUID();

export function unexpectedMessage(requestId: string, what = "Something went wrong."): string {
  return `${what} Please try again. If it keeps happening, quote reference ${shortRef(requestId)}.`;
}

/**
 * Runs `work`. It may return any value (including a { ok: false } rule result
 * of its own), throw an AppError, or call redirect()/notFound().
 */
export async function runAction<T>(
  name: string,
  work: (ctx: { requestId: string; setUser: (id: string) => void }) => Promise<T>,
  opts: { what?: string } = {},
): Promise<T | ActionFailure> {
  const requestId = newRequestId();
  return runWithContext({ requestId }, async () => {
    const started = Date.now();
    let outcome = "ok";
    try {
      const result = await work({ requestId, setUser: setContextUser });
      if (result && typeof result === "object" && "ok" in result && result.ok === false) outcome = "refused";
      return result;
    } catch (err) {
      unstable_rethrow(err); // redirect() and notFound() are control flow, not failures
      if (err instanceof AppError) {
        outcome = err.code;
        return { ok: false, code: err.code, error: err.message, requestId } as const;
      }
      outcome = "INTERNAL";
      logger.error("action failed", { action: name, err });
      return { ok: false, code: "INTERNAL", error: unexpectedMessage(requestId, opts.what), requestId } as const;
    } finally {
      logger.info("action", { action: name, outcome, ms: Date.now() - started });
    }
  });
}
