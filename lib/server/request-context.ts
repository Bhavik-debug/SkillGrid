// Carries the request id through async calls, so logs, queued jobs and error
// messages written anywhere below a request share one id without passing it
// through every function.

import { AsyncLocalStorage } from "node:async_hooks";

export const REQUEST_ID_HEADER = "x-request-id";

/** The id a trusted proxy or client sent if it looks like one, otherwise a new one. */
export function requestIdFrom(headers: Headers): string {
  const given = headers.get(REQUEST_ID_HEADER);
  return given && /^[\w.:-]{8,64}$/.test(given) ? given : crypto.randomUUID();
}

export type RequestContext = { requestId: string; userId?: string };

const holder = globalThis as unknown as { __sgRequestContext?: AsyncLocalStorage<RequestContext> };
const storage = (holder.__sgRequestContext ??= new AsyncLocalStorage<RequestContext>());

/** Short form of a request id for people to quote. Logs hold the full id, so it still greps. */
export const shortRef = (requestId: string) => requestId.slice(0, 8);

export function runWithContext<T>(ctx: RequestContext, fn: () => T): T {
  return storage.run(ctx, fn);
}

export function currentContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Attaches the user to the current context once authentication has identified them. */
export function setContextUser(userId: string): void {
  const ctx = storage.getStore();
  if (ctx) ctx.userId = userId;
}
