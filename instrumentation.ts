import type { Instrumentation } from "next";

/** Runs once when a server starts: refuse to start misconfigured, and say what is switched off. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { checkConfig } = await import("@/lib/config");
  const { logger } = await import("@/lib/server/logger");
  const { errors, disabled } = checkConfig();
  if (errors.length > 0) throw new Error(`SkillGrid can't start:\n- ${errors.join("\n- ")}\nSee .env.example.`);
  for (const d of disabled) logger.info("integration off", { integration: d.name, effect: d.effect });
}

/** Page and action errors. `digest` is the reference the error page shows. */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // The visitor navigated away while a page was streaming. Nothing failed.
  if (err instanceof Error && /^The destination stream (closed early|errored while writing data)\.$/.test(err.message)) return;
  const { logger } = await import("@/lib/server/logger");
  logger.error("unhandled request error", {
    err,
    requestId: request.headers["x-request-id"],
    digest: (err as { digest?: string }).digest,
    method: request.method,
    // Without the query string, which can hold OAuth codes.
    path: request.path.split("?")[0],
    route: context.routePath,
    kind: context.routeType,
  });
};
