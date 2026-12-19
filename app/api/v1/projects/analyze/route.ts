import { analyzeBody } from "@/lib/schemas/api";
import { analyseProject } from "@/lib/project-analysis";
import { ok, parseBody, route } from "@/lib/server/api";
import { RATE_LIMITS } from "@/lib/server/rate-limit";

// POST /api/v1/projects/analyze {"description": "..."} -- required skills and roles for a project idea.
// LLM when configured, validated against the catalog; deterministic keyword fallback otherwise.
export const POST = route({ access: "onboarded", rateLimit: RATE_LIMITS.ai }, async ({ req }) => {
  const { description } = await parseBody(req, analyzeBody);
  return ok(await analyseProject(description.normalize("NFKC").replace(/\s+/g, " ")));
});
