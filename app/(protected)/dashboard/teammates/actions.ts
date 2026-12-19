"use server";

import { findTeammatesForSkills, type IdeaTeammate } from "@/lib/discovery";
import { validateIdea, type IdeaSkill } from "@/lib/idea-breakdown-core";
import { analyseProject } from "@/lib/project-analysis";
import { RATE_LIMITS } from "@/lib/server/rate-limit";
import { userAction } from "@/lib/server/user-action";

// Server action behind the "Describe your idea" panel on /dashboard/teammates.
// Breaks the idea into catalog skills (LLM, with a keyword fallback when the
// LLM is unavailable -- lib/project-analysis.ts), then finds people who hold
// any of them. Expected failures come back as { ok: false, error }.

export type IdeaMatchResult =
  | { ok: true; summary: string; skills: IdeaSkill[]; teammates: IdeaTeammate[]; method: "llm" | "keyword"; notice?: string }
  | { ok: false; error: string };

export async function matchIdeaAction(idea: string): Promise<IdeaMatchResult> {
  const check = validateIdea(idea);
  if (!check.ok) return check;

  return userAction<IdeaMatchResult>(
    "idea.match",
    async (user) => {
      const analysis = await analyseProject(check.idea);
      if (analysis.skills.length === 0) {
        return { ok: false, error: "Couldn't work out the skills for that idea. Try naming the technologies you plan to use." };
      }
      const slugs = analysis.skills.flatMap((s) => (s.slug ? [s.slug] : []));
      const teammates = await findTeammatesForSkills(user.id, slugs);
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
    },
    // Shared across instances when Redis is configured, so the LLM bill can't
    // be run up by spreading requests over serverless instances.
    { onboarded: true, rateLimit: RATE_LIMITS.ai, what: "The idea couldn't be analysed." },
  );
}
