// "Download my data": everything SkillGrid stores about the requesting
// user, as JSON. Peer feedback they received is included as aggregated
// evidence, not per-rater rows, so exporting never reveals who rated whom.

import { prisma } from "@/lib/prisma";

export async function exportUserData(userId: string) {
  const [user, skills, scores, evidence, teams, invites, notifications, prefs, history, feedbackGiven] = await Promise.all([
    prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, image: true, role: true, createdAt: true, profile: true },
    }),
    prisma.userSkill.findMany({ where: { userId }, select: { level: true, createdAt: true, skill: { select: { slug: true, name: true } } } }),
    prisma.skillScore.findMany({ where: { userId }, select: { score: true, verified: true, updatedAt: true, skill: { select: { slug: true } } } }),
    prisma.evidenceRecord.findMany({ where: { userId }, select: { id: true, source: true, payload: true, createdAt: true } }),
    prisma.teamMember.findMany({
      where: { userId },
      select: { role: true, joinedAt: true, team: { select: { name: true } }, hackathon: { select: { name: true, slug: true } } },
    }),
    prisma.teamInvite.findMany({
      where: { OR: [{ userId }, { createdById: userId }] },
      select: { kind: true, status: true, createdAt: true, respondedAt: true, team: { select: { name: true } } },
    }),
    prisma.notification.findMany({ where: { userId }, orderBy: { createdAt: "desc" }, take: 500 }),
    prisma.notificationPreference.findMany({ where: { userId } }),
    prisma.scoreHistory.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    prisma.peerFeedback.findMany({
      where: { fromUserId: userId },
      select: { level: true, createdAt: true, skill: { select: { slug: true } }, hackathon: { select: { slug: true } } },
    }),
  ]);
  return {
    exportedAt: new Date().toISOString(),
    user,
    skills,
    scores,
    // Private blob URLs are omitted: they're server-side handles, not something to hand out.
    evidence: evidence.map((e) => {
      const payload = { ...((e.payload ?? {}) as Record<string, unknown>) };
      delete payload.fileUrl;
      return { ...e, payload };
    }),
    teams,
    invites,
    notifications,
    notificationPreferences: prefs,
    scoreHistory: history,
    peerFeedbackGiven: feedbackGiven,
  };
}
