import { requireAdminActor } from "@/lib/admin-users";
import { audit } from "@/lib/audit";
import { kickWorker } from "@/lib/jobs/kick";
import { notify } from "@/lib/notifications";
import type { Actor } from "@/lib/policy";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { getCatalog, invalidateCatalog, isUniqueViolation, type Db } from "@/lib/skill-catalog";
import { computeKeys, suggestSimilarIn, type SkillSearchResult } from "@/lib/skill-catalog-core";
import { skillKey } from "@/lib/skill-normalize";
import { scheduleScoreRecompute } from "@/lib/skill-score";
import { groupRequests, parseApproval, pickDisplayName, type ApprovalInput } from "@/lib/skill-review-core";

// Admin side of skill reports (spec 3.2). Each decision is one
// transaction that re-reads the still-pending rows, so a double-click or
// two admins acting at once resolve each report exactly once.

export type QueueGroup = {
  key: string;
  displayName: string;
  spellings: { rawName: string; count: number }[];
  reporters: number;
  notes: string[];
  oldest: string;
  similar: SkillSearchResult[];
};

export async function listReviewQueue(): Promise<QueueGroup[]> {
  const rows = await prisma.skillRequest.findMany({
    where: { status: "PENDING" },
    select: { id: true, userId: true, rawName: true, key: true, note: true, createdAt: true },
  });
  const catalog = await getCatalog();
  return groupRequests(rows).map((g) => ({
    key: g.key,
    displayName: pickDisplayName(g),
    spellings: g.spellings,
    reporters: g.reporters,
    notes: g.notes,
    oldest: g.oldest.toISOString(),
    similar: suggestSimilarIn(catalog, g.key, 3),
  }));
}

export type ReviewResult = { ok: true; message: string; userIds?: string[] } | { ok: false; error: string };

type Outcome = { key: string; message: string; toReporter: string; userIds: string[]; skillsChanged: boolean };

/**
 * What every decision also does, inside the decision's own transaction: the
 * audit entry, a notification to each reporter, and (when they gained a
 * skill) one coalesced score recompute job per reporter.
 */
async function record(db: Db, actor: Actor, o: Outcome): Promise<void> {
  for (const userId of o.userIds) {
    if (o.skillsChanged) await scheduleScoreRecompute(db, userId, "ADMIN_CHANGE");
    await notify(db, {
      userId,
      type: "SKILL_REQUEST_RESOLVED",
      title: "Your skill request was reviewed",
      body: o.toReporter,
      link: "/profile/skills",
    });
  }
  await audit(db, {
    actorId: actor.id,
    action: "skill_request.reviewed",
    entityType: "skill_request",
    entityId: o.key,
    metadata: { users: o.userIds.length, message: o.message },
  });
}

async function finish(result: ReviewResult): Promise<ReviewResult> {
  if (result.ok) {
    invalidateCatalog();
    await invalidate("catalog");
    kickWorker();
  }
  return result;
}

const NOTHING_PENDING: ReviewResult = { ok: true, message: "Nothing pending for this skill any more." };

function people(n: number) {
  return `${n} ${n === 1 ? "person" : "people"}`;
}

// Marks a group's pending reports resolved and gives every reporter the
// skill at the level they asked for (skipping anyone who already has it).
async function resolveGroup(db: Db, key: string, status: "APPROVED" | "MERGED", skillId: string): Promise<string[]> {
  const pending = await db.skillRequest.findMany({
    where: { key, status: "PENDING" },
    select: { id: true, userId: true, requestedLevel: true },
  });
  if (pending.length === 0) return [];
  await db.skillRequest.updateMany({
    where: { id: { in: pending.map((p) => p.id) } },
    data: { status, resolvedSkillId: skillId, reviewedAt: new Date() },
  });
  await db.userSkill.createMany({
    data: pending.map((p) => ({ userId: p.userId, skillId, level: p.requestedLevel })),
    skipDuplicates: true,
  });
  return [...new Set(pending.map((p) => p.userId))];
}

export async function approveGroup(actor: Actor, key: string, input: ApprovalInput): Promise<ReviewResult> {
  requireAdminActor(actor);
  const parsed = parseApproval(input);
  if (!parsed.ok) return { ok: false, error: parsed.error };
  const { name, slug, category, aliases, strictMatch } = parsed.value;
  const keys = [...new Set([...computeKeys(slug, name, aliases), key])];

  try {
    const result = await prisma.$transaction(async (tx): Promise<ReviewResult> => {
      if ((await tx.skillRequest.count({ where: { key, status: "PENDING" } })) === 0) return NOTHING_PENDING;
      if (await tx.skill.findUnique({ where: { slug }, select: { id: true } })) {
        return { ok: false, error: `The slug "${slug}" is taken. Use Merge into instead.` };
      }
      const clash = await tx.skill.findFirst({ where: { keys: { hasSome: keys } }, select: { name: true } });
      if (clash) return { ok: false, error: `This overlaps with "${clash.name}". Use Merge into instead.` };

      const skill = await tx.skill.create({
        data: { slug, name, aliases, keys, category, strictMatch, origin: "REQUESTED" },
        select: { id: true },
      });
      const userIds = await resolveGroup(tx, key, "APPROVED", skill.id);
      const message = `Added ${name} for ${people(userIds.length)}.`;
      await record(tx, actor, { key, message, toReporter: `${name} is now in the catalog and on your profile.`, userIds, skillsChanged: true });
      return { ok: true, message, userIds };
    });
    return await finish(result);
  } catch (err) {
    if (isUniqueViolation(err)) return { ok: false, error: "That skill was just created. Use Merge into instead." };
    throw err;
  }
}

export async function mergeGroup(actor: Actor, key: string, targetSlug: string, addAlias: boolean): Promise<ReviewResult> {
  requireAdminActor(actor);
  return finish(
    await prisma.$transaction(async (tx): Promise<ReviewResult> => {
      const pending = await tx.skillRequest.findMany({
        where: { key, status: "PENDING" },
        select: { userId: true, rawName: true, key: true, note: true, id: true, createdAt: true },
      });
      if (pending.length === 0) return NOTHING_PENDING;
      const target = await tx.skill.findUnique({
        where: { slug: targetSlug.trim() },
        select: { id: true, name: true, aliases: true, keys: true },
      });
      if (!target) return { ok: false, error: `No skill with the slug "${targetSlug.trim()}".` };

      if (addAlias) {
        const alias = pickDisplayName(groupRequests(pending)[0]);
        const aliasKey = skillKey(alias);
        const owner = await tx.skill.findFirst({
          where: { keys: { has: aliasKey }, NOT: { id: target.id } },
          select: { name: true },
        });
        if (owner) return { ok: false, error: `"${alias}" already belongs to ${owner.name}. Merge without the alias.` };
        if (!target.keys.includes(aliasKey)) {
          await tx.skill.update({
            where: { id: target.id },
            data: { aliases: [...target.aliases, alias], keys: [...target.keys, aliasKey] },
          });
        }
      }

      const userIds = await resolveGroup(tx, key, "MERGED", target.id);
      const message = `Merged into ${target.name} for ${people(userIds.length)}.`;
      await record(tx, actor, { key, message, toReporter: `It's already in the catalog as ${target.name}, which is now on your profile.`, userIds, skillsChanged: true });
      return { ok: true, message, userIds };
    }),
  );
}

export async function rejectGroup(actor: Actor, key: string, reason: string): Promise<ReviewResult> {
  requireAdminActor(actor);
  const why = reason.trim();
  if (why.length < 3 || why.length > 300) return { ok: false, error: "Give a short reason (3 to 300 characters). The people who asked will see it." };
  return finish(
    await prisma.$transaction(async (tx): Promise<ReviewResult> => {
      const pending = await tx.skillRequest.findMany({ where: { key, status: "PENDING" }, select: { id: true, userId: true, rawName: true } });
      const { count } = await tx.skillRequest.updateMany({
        where: { id: { in: pending.map((p) => p.id) }, status: "PENDING" },
        data: { status: "REJECTED", rejectReason: why, reviewedAt: new Date() },
      });
      if (count === 0) return NOTHING_PENDING;
      const userIds = pending.map((p) => p.userId);
      const message = `Rejected ${count} ${count === 1 ? "report" : "reports"}.`;
      await record(tx, actor, { key, message, toReporter: `"${pending[0].rawName}" wasn't added to the catalog: ${why}`, userIds, skillsChanged: false });
      return { ok: true, message, userIds };
    }),
  );
}
