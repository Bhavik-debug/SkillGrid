// Developer profiles as other members see them. Deliberately excludes
// email, resume files, GitHub tokens/usernames and evidence payloads: only
// what a teammate needs to judge fit.

import { prisma } from "@/lib/prisma";
import { cached } from "@/lib/server/cache";

export type PublicProfile = {
  id: string;
  name: string;
  image: string | null;
  evidenceScore: number;
  availability: string | null;
  interests: string[];
  skills: { slug: string; name: string; category: string; score: number; verified: boolean }[];
  hackathonsJoined: number;
};

const TTL_MS = 5 * 60_000;

/** Null for unknown or not-yet-onboarded users (their profile isn't public yet). */
export async function getPublicProfile(userId: string): Promise<PublicProfile | null> {
  // Keyed by the profile owner and invalidated by recomputeUserScores, so a
  // score change is visible on the next read.
  return cached(`profile:${userId}`, "public", TTL_MS, async () => {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        image: true,
        profile: { select: { onboardingCompletedAt: true, evidenceScore: true, availability: true, interestTags: true } },
        skillScores: {
          orderBy: { score: "desc" },
          select: { score: true, verified: true, skill: { select: { slug: true, name: true, category: true } } },
        },
        _count: { select: { teamMemberships: true } },
      },
    });
    if (!user?.profile?.onboardingCompletedAt) return null;
    return {
      id: user.id,
      name: user.name ?? "SkillGrid member",
      image: user.image,
      evidenceScore: user.profile.evidenceScore,
      availability: user.profile.availability,
      interests: user.profile.interestTags,
      skills: user.skillScores.map((s) => ({ ...s.skill, score: s.score, verified: s.verified })),
      hackathonsJoined: user._count.teamMemberships,
    };
  });
}
