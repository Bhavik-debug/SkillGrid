// Turns a natural-language project description into required skills and
// roles. The LLM path (lib/idea-breakdown.ts) understands intent ("a chat
// app" needs websockets); the keyword path only finds what is named. Every
// LLM skill is validated against the catalog before use, and any LLM
// failure -- missing key, timeout, 5xx, unusable JSON -- degrades to the
// keyword path instead of failing the request.

import { breakDownIdea, IdeaBreakdownError } from "@/lib/idea-breakdown";
import { inferRoles, keywordSkills, type AnalysedSkill, type Role } from "@/lib/project-analysis-core";
import { logger } from "@/lib/server/logger";
import { getCatalog } from "@/lib/skill-catalog";

export type ProjectAnalysis = {
  method: "llm" | "keyword";
  summary: string;
  skills: AnalysedSkill[];
  roles: { role: Role; skills: string[] }[];
  /** Why the keyword fallback was used, when it was. */
  fallbackReason?: string;
};

export async function analyseProject(
  idea: string,
  deps: { breakDown?: typeof breakDownIdea } = {},
): Promise<ProjectAnalysis> {
  const catalog = await getCatalog();
  const bySlug = new Map(catalog.map((s) => [s.slug, s]));
  const breakDown = deps.breakDown ?? breakDownIdea;

  try {
    const result = await breakDown(idea);
    const named = new Set(keywordSkills(idea, catalog, 50).map((s) => s.slug));
    const skills: AnalysedSkill[] = result.skills.map((s, i) => {
      const cat = s.slug ? bySlug.get(s.slug) : undefined;
      // Higher when the text names the skill outright; lower for later, inferred picks.
      const confidence = s.slug && named.has(s.slug) ? 0.95 : Math.max(0.5, 0.85 - i * 0.05);
      return { slug: s.slug, name: s.name, why: s.why, category: cat?.category ?? null, confidence: Math.round(confidence * 100) / 100, source: "llm" };
    });
    return { method: "llm", summary: result.summary, skills, roles: inferRoles(catalogOnly(skills)) };
  } catch (err) {
    const reason = err instanceof IdeaBreakdownError ? err.message : "The AI service failed unexpectedly.";
    if (!(err instanceof IdeaBreakdownError)) logger.error("project analysis LLM path crashed", { err });
    const skills = keywordSkills(idea, catalog);
    return {
      method: "keyword",
      summary: skills.length ? "Skills named in your description." : "No catalog skills were named in the description.",
      skills,
      roles: inferRoles(catalogOnly(skills)),
      fallbackReason: reason,
    };
  }
}

function catalogOnly(skills: readonly AnalysedSkill[]) {
  return skills.flatMap((s) => (s.slug && s.category ? [{ slug: s.slug, name: s.name, category: s.category }] : []));
}
