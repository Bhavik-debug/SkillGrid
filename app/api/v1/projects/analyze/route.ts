import { z } from "zod";

import { MAX_IDEA_LENGTH, MIN_IDEA_LENGTH } from "@/lib/idea-breakdown-core";
import { analyseProject } from "@/lib/project-analysis";
import { ok, parseBody, route } from "@/lib/server/api";
import { RATE_LIMITS } from "@/lib/server/rate-limit";

const body = z.object({ description: z.string().trim().min(MIN_IDEA_LENGTH).max(MAX_IDEA_LENGTH) });

// POST /api/v1/projects/analyze {"description": "..."} -- required skills and roles for a project idea.
// LLM when configured, validated against the catalog; deterministic keyword fallback otherwise.
export const POST = route({ access: "onboarded", rateLimit: RATE_LIMITS.ai }, async ({ req }) => {
  const { description } = await parseBody(req, body);
  return ok(await analyseProject(description.normalize("NFKC").replace(/\s+/g, " ")));
});
