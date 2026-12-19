// Creating, editing, publishing and hiding hackathons. Shared by the admin
// pages and /api/v1/admin/hackathons.

import type { HackathonVisibility, Prisma } from "@prisma/client";

import { requireAdminActor } from "@/lib/admin-users";
import { audit } from "@/lib/audit";
import { isFeedSource } from "@/lib/hackathon-feeds-core";
import type { ParsedHackathon } from "@/lib/hackathon-input";
import type { Actor } from "@/lib/policy";
import { prisma } from "@/lib/prisma";
import { invalidate } from "@/lib/server/cache";
import { conflict, notFound } from "@/lib/server/errors";
import { isUniqueViolation } from "@/lib/skill-catalog";

const ADMIN_SELECT = {
  id: true,
  slug: true,
  name: true,
  startsAt: true,
  endsAt: true,
  teamSizeMin: true,
  teamSizeMax: true,
  source: true,
  url: true,
  location: true,
  visibility: true,
  adminEditedAt: true,
  isDemo: true,
  _count: { select: { teams: true } },
} as const satisfies Prisma.HackathonSelect;

export type AdminHackathon = Prisma.HackathonGetPayload<{ select: typeof ADMIN_SELECT }>;

/** Imported hackathons that have ended are only clutter here; hand-made ones stay listed. */
export async function listHackathonsForAdmin(actor: Actor, now = new Date()): Promise<AdminHackathon[]> {
  requireAdminActor(actor);
  return prisma.hackathon.findMany({
    where: { OR: [{ source: null }, { endsAt: { gt: now } }] },
    orderBy: [{ startsAt: "asc" }, { id: "asc" }],
    select: ADMIN_SELECT,
  });
}

function nameTaken(err: unknown): never {
  if (isUniqueViolation(err)) throw conflict("A hackathon with that name already exists.");
  throw err;
}

export async function createHackathon(actor: Actor, input: ParsedHackathon): Promise<AdminHackathon> {
  requireAdminActor(actor);
  const row = await prisma
    .$transaction(async (tx) => {
      const h = await tx.hackathon.create({ data: { ...input, createdById: actor.id }, select: ADMIN_SELECT });
      await audit(tx, { actorId: actor.id, action: "hackathon.created", entityType: "hackathon", entityId: h.id });
      return h;
    })
    .catch(nameTaken);
  await invalidate("hackathons");
  return row;
}

/** Replaces the details. The slug is kept when none is given, so existing links keep working. */
export async function updateHackathon(actor: Actor, id: string, input: ParsedHackathon, opts: { keepSlug?: boolean } = {}): Promise<AdminHackathon> {
  requireAdminActor(actor);
  const row = await prisma
    .$transaction(async (tx) => {
      const before = await tx.hackathon.findUnique({ where: { id }, select: ADMIN_SELECT });
      if (!before) throw notFound("That hackathon doesn't exist.");
      const [largest] = await tx.$queryRaw<{ size: number }[]>`
        SELECT COUNT(*)::int AS size FROM team_members WHERE "hackathonId" = ${id} GROUP BY "teamId" ORDER BY 1 DESC LIMIT 1`;
      if (largest && input.teamSizeMax < largest.size) {
        throw conflict(`A team already has ${largest.size} members, so the largest team can't be smaller than that.`);
      }
      const { slug, ...details } = input;
      const after = await tx.hackathon.update({
        where: { id },
        // From here on the feed sync leaves this hackathon's details alone.
        data: { ...details, ...(opts.keepSlug ? {} : { slug }), adminEditedAt: new Date() },
        select: ADMIN_SELECT,
      });
      const changed = (["name", "slug", "startsAt", "endsAt", "teamSizeMin", "teamSizeMax", "url", "location"] as const).filter(
        (k) => String(before[k]) !== String(after[k]),
      );
      await audit(tx, { actorId: actor.id, action: "hackathon.updated", entityType: "hackathon", entityId: id, metadata: { changed } });
      return after;
    })
    .catch(nameTaken);
  await invalidate("hackathons");
  return row;
}

export async function setHackathonVisibility(actor: Actor, id: string, visibility: HackathonVisibility): Promise<AdminHackathon> {
  requireAdminActor(actor);
  const row = await prisma.$transaction(async (tx) => {
    const { count } = await tx.hackathon.updateMany({ where: { id }, data: { visibility } });
    if (count === 0) throw notFound("That hackathon doesn't exist.");
    await audit(tx, { actorId: actor.id, action: "hackathon.visibility_changed", entityType: "hackathon", entityId: id, metadata: { visibility } });
    return tx.hackathon.findUniqueOrThrow({ where: { id }, select: ADMIN_SELECT });
  });
  await invalidate("hackathons");
  return row;
}

/** Publishes every pending hackathon from one source, or from all of them. */
export async function publishPendingHackathons(actor: Actor, source?: string): Promise<number> {
  requireAdminActor(actor);
  const only = source && isFeedSource(source) ? source : null;
  const count = await prisma.$transaction(async (tx) => {
    const { count } = await tx.hackathon.updateMany({
      where: { visibility: "PENDING", ...(only ? { source: only } : {}) },
      data: { visibility: "PUBLISHED" },
    });
    if (count > 0) {
      await audit(tx, { actorId: actor.id, action: "hackathon.published_pending", entityType: "hackathon", entityId: only ?? "all", metadata: { count } });
    }
    return count;
  });
  await invalidate("hackathons");
  return count;
}
