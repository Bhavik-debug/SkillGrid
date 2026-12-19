// Account deletion. Everything personal goes; what other people rely on stays
// without a name on it: the ratings this person gave still count for the
// teammates who received them, under a random id nobody can trace back.

import { randomUUID } from "node:crypto";

import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { notify } from "@/lib/notifications";
import { prisma } from "@/lib/prisma";
import { removeStoredFiles } from "@/lib/resumes";
import { invalidate } from "@/lib/server/cache";
import { conflict, notFound } from "@/lib/server/errors";
import { logger } from "@/lib/server/logger";
import { nextLead } from "@/lib/team-rules";

export async function deleteAccount(userId: string): Promise<void> {
  const { files, teamsLeft } = await prisma.$transaction(
    async (tx) => {
      const [user] = await tx.$queryRaw<{ email: string | null; role: string; name: string | null }[]>`
        SELECT email, role::text, name FROM users WHERE id = ${userId} FOR UPDATE`;
      if (!user) throw notFound("That account no longer exists.");
      if (user.role === "ADMIN") {
        // Locks the other admins too, so two of them can't both leave at once.
        const others = await tx.$queryRaw<unknown[]>`
          SELECT 1 FROM users WHERE role = 'ADMIN' AND id <> ${userId} AND "suspendedAt" IS NULL FOR UPDATE`;
        if (others.length === 0) throw conflict("You're the only admin. Make someone else an admin before deleting your account.");
      }

      // Rows are locked in id order, as everywhere else, so this can't deadlock with joins and leaves.
      const teams = await tx.$queryRaw<{ id: string }[]>`
        SELECT t.id FROM teams t JOIN team_members m ON m."teamId" = t.id
        WHERE m."userId" = ${userId} ORDER BY t.id FOR UPDATE OF t`;
      for (const { id } of teams) await leaveForGood(tx, id, userId);

      const formerRater = randomUUID();
      await tx.peerFeedback.updateMany({ where: { fromUserId: userId }, data: { fromUserId: null, formerRater } });
      await tx.feedbackComment.updateMany({ where: { fromUserId: userId }, data: { fromUserId: null } });
      // Invites this person sent as a lead to others. Their own rows go with the user.
      await tx.teamInvite.updateMany({
        where: { createdById: userId, status: "PENDING" },
        data: { status: "CANCELLED", respondedAt: new Date() },
      });
      await tx.$executeRaw`
        UPDATE jobs SET status = 'CANCELLED' WHERE status = 'PENDING' AND payload->>'userId' = ${userId}`;
      // This entry quotes links from the person's own profile.
      await tx.auditLog.deleteMany({ where: { entityId: userId, action: "profile.unsafe_links_removed" } });
      if (user.email) await tx.verificationToken.deleteMany({ where: { identifier: user.email } });

      const files = (await tx.resume.findMany({ where: { userId }, select: { storageKey: true } })).map((r) => r.storageKey);
      // Cascades to sessions, accounts, profile, skills, evidence, scores, resumes, invites and notifications.
      await tx.user.delete({ where: { id: userId } });
      await audit(tx, { actorId: null, action: "user.deleted", entityType: "user", entityId: userId, metadata: { teams: teams.length } });
      return { files, teamsLeft: teams.length };
    },
    { timeout: 20_000 },
  );

  await removeStoredFiles(files);
  await invalidate(`profile:${userId}`);
  kickWorker();
  logger.info("account deleted", { userId, files: files.length, teamsLeft });
}

async function leaveForGood(tx: Parameters<typeof audit>[0], teamId: string, userId: string): Promise<void> {
  const team = await tx.team.findUniqueOrThrow({
    where: { id: teamId },
    select: {
      name: true,
      hackathon: { select: { name: true, slug: true, endsAt: true } },
      members: { select: { userId: true, role: true, joinedAt: true } },
      _count: { select: { feedback: true } },
    },
  });
  const leader = nextLead(team.members, userId);
  if (leader === null) {
    // Former teammates' ratings hang off the team, so a team with feedback outlives its last member.
    if (team._count.feedback === 0) {
      await tx.team.delete({ where: { id: teamId } });
      await audit(tx, { actorId: null, action: "team.deleted", entityType: "team", entityId: teamId, metadata: { reason: "last member deleted their account" } });
    } else {
      await tx.teamMember.delete({ where: { teamId_userId: { teamId, userId } } });
      await tx.team.update({ where: { id: teamId }, data: { listed: false } });
    }
    return;
  }
  await tx.teamMember.delete({ where: { teamId_userId: { teamId, userId } } });
  const promoted = team.members.find((m) => m.userId === leader)!.role !== "LEAD";
  if (promoted) await tx.teamMember.update({ where: { teamId_userId: { teamId, userId: leader } }, data: { role: "LEAD" } });
  if (team.hackathon.endsAt <= new Date()) return; // nobody needs to hear about a finished hackathon
  for (const m of team.members) {
    if (m.userId === userId) continue;
    const lead = promoted && m.userId === leader;
    await notify(tx, {
      userId: m.userId,
      type: lead ? "TEAM_LEAD_CHANGED" : "TEAM_MEMBER_LEFT",
      title: lead ? `You now lead ${team.name}` : `A teammate left ${team.name}`,
      body: lead
        ? `The previous lead of ${team.name} deleted their account, so you are now the lead for ${team.hackathon.name}.`
        : `A member of ${team.name} deleted their account. There is an open seat for ${team.hackathon.name}.`,
      link: `/hackathons/${team.hackathon.slug}`,
    });
  }
}
