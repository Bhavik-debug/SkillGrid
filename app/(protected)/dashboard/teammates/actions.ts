"use server";

import { auth } from "@/auth";
import { findTeammatesForSkills, type IdeaTeammate } from "@/lib/discovery";
import { validateIdea, type IdeaSkill } from "@/lib/idea-breakdown-core";
import { analyseProject } from "@/lib/project-analysis";
import { logger } from "@/lib/server/logger";
import { RATE_LIMITS, checkRateLimit } from "@/lib/server/rate-limit";

// Server action behind the "Describe your idea" panel on /dashboard/teammates.
// Breaks the idea into catalog skills (LLM, with a keyword fallback when the
// LLM is unavailable -- lib/project-analysis.ts), then finds people who hold
// any of them. Expected failures come back as { ok: false, error }.

export type IdeaMatchResult =
  | { ok: true; summary: string; skills: IdeaSkill[]; teammates: IdeaTeammate[]; method: "llm" | "keyword"; notice?: string }
  | { ok: false; error: string };

export async function matchIdeaAction(idea: string): Promise<IdeaMatchResult> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, error: "Please sign in again." };

  const check = validateIdea(idea);
  if (!check.ok) return check;

  // Shared across instances when Redis is configured, so the LLM bill can't
  // be run up by spreading requests over serverless instances.
  const limit = await checkRateLimit(RATE_LIMITS.ai, `u:${userId}`);
  if (!limit.allowed) {
    return { ok: false, error: `Too many idea searches. Try again in ${Math.ceil(limit.resetMs / 1000)}s.` };
  }

  try {
    const analysis = await analyseProject(check.idea);
    if (analysis.skills.length === 0) {
      return { ok: false, error: "Couldn't work out the skills for that idea. Try naming the technologies you plan to use." };
    }
    const slugs = analysis.skills.flatMap((s) => (s.slug ? [s.slug] : []));
    const teammates = await findTeammatesForSkills(userId, slugs);
    return {
      ok: true,
      summary: analysis.summary,
      skills: analysis.skills.map(({ slug, name, why }) => ({ slug, name, why })),
      teammates,
      method: analysis.method,
      ...(analysis.method === "keyword"
        ? { notice: "AI analysis is unavailable right now, so these are the skills your description names directly." }
        : {}),
    };
  } catch (err) {
    logger.error("matchIdeaAction failed", { err });
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
