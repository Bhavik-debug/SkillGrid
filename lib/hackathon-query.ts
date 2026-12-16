// Hackathon discovery for the API: search, status filter, keyset pagination,
// cached. Only PUBLISHED hackathons, so the cache key never depends on who
// is asking and the cached data is the same for every viewer.

import type { Prisma } from "@prisma/client";

import { prisma } from "@/lib/prisma";
import { cached } from "@/lib/server/cache";
import { badRequest } from "@/lib/server/errors";
import { hackathonPhase, type HackathonPhase } from "@/lib/team-rules";

export type HackathonStatus = "open" | "upcoming" | "running" | "ended" | "all";

export type HackathonListItem = {
  id: string;
  slug: string;
  name: string;
  startsAt: Date;
  endsAt: Date;
  teamSizeMin: number;
  teamSizeMax: number;
  source: string | null;
  url: string | null;
  location: string | null;
  phase: HackathonPhase;
  teams: number;
  participants: number;
};

const LIST_TTL_MS = 60_000;

function encode(row: { startsAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify([row.startsAt.toISOString(), row.id])).toString("base64url");
}

function decode(cursor: string): { startsAt: Date; id: string } {
  try {
    const [t, id] = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as [string, string];
    const startsAt = new Date(t);
    if (typeof id !== "string" || Number.isNaN(startsAt.getTime())) throw new Error();
    return { startsAt, id };
  } catch {
    throw badRequest("Invalid pagination cursor.");
  }
}

/**
 * Ended hackathons page newest-first; every other status pages soonest-first.
 * The keyset is (startsAt, id), matching the (visibility, startsAt) index.
 */
export async function searchHackathons(opts: {
  q?: string;
  status?: HackathonStatus;
  source?: string;
  cursor?: string;
  limit?: number;
}): Promise<{ items: HackathonListItem[]; nextCursor: string | null }> {
  const status = opts.status ?? "open";
  const limit = Math.min(50, Math.max(1, opts.limit ?? 20));
  const q = opts.q?.trim().slice(0, 100) || undefined;
  const key = JSON.stringify({ q: q?.toLowerCase(), status, source: opts.source ?? null, cursor: opts.cursor ?? null, limit });

  return cached("hackathons", key, LIST_TTL_MS, async () => {
    const now = new Date();
    const desc = status === "ended";
    const after = opts.cursor ? decode(opts.cursor) : null;
    const where: Prisma.HackathonWhereInput = {
      visibility: "PUBLISHED",
      ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { location: { contains: q, mode: "insensitive" } }] } : {}),
      ...(opts.source ? { source: opts.source } : {}),
      ...(status === "open" ? { endsAt: { gt: now } } : {}),
      ...(status === "upcoming" ? { startsAt: { gt: now } } : {}),
      ...(status === "running" ? { startsAt: { lte: now }, endsAt: { gt: now } } : {}),
      ...(status === "ended" ? { endsAt: { lte: now } } : {}),
      ...(after
        ? {
            AND: [
              desc
                ? { OR: [{ startsAt: { lt: after.startsAt } }, { startsAt: after.startsAt, id: { lt: after.id } }] }
                : { OR: [{ startsAt: { gt: after.startsAt } }, { startsAt: after.startsAt, id: { gt: after.id } }] },
            ],
          }
        : {}),
    };
    const rows = await prisma.hackathon.findMany({
      where,
      orderBy: desc ? [{ startsAt: "desc" }, { id: "desc" }] : [{ startsAt: "asc" }, { id: "asc" }],
      take: limit + 1,
      select: {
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
        _count: { select: { teams: true, participations: true } },
      },
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(({ _count, ...h }) => ({
        ...h,
        phase: hackathonPhase(now, h.startsAt, h.endsAt),
        teams: _count.teams,
        participants: _count.participations,
      })),
      nextCursor: rows.length > limit ? encode(page[page.length - 1]) : null,
    };
  });
}
