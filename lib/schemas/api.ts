// Query strings and JSON bodies of /api/v1 that aren't shared with a form
// (those live in domain.ts). Handlers parse with these and lib/openapi.ts
// documents them, so the two can't drift apart.

import { z } from "zod";

import { TEAMMATE_SORTS } from "@/lib/discovery-core";
import { MAX_IDEA_LENGTH, MIN_IDEA_LENGTH } from "@/lib/idea-breakdown-core";
import { NOTIFICATION_TYPES } from "@/lib/notifications-core";
import { AVAILABILITY_OPTIONS, INTEREST_TAGS } from "@/lib/onboarding-options";
import { MAX_LOOKING_FOR, teamNeed } from "@/lib/schemas/domain";
import { cursor, id, limit, listOf, page, slug, weightedSkill } from "@/lib/server/schemas";
import { SKILL_CATEGORIES } from "@/lib/skill-catalog-core";

export const skillsQuery = z.object({
  q: z.string().trim().max(60).optional(),
  category: z.enum(SKILL_CATEGORIES).optional(),
  limit,
});

export const hackathonsQuery = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.enum(["open", "upcoming", "running", "ended", "all"]).default("open"),
  source: z.enum(["devfolio", "unstop", "devpost"]).optional(),
  cursor,
  limit,
});

export const developersQuery = z.object({
  skill: listOf(slug, 3).describe("Up to 3 slugs, repeated or comma-separated. People must hold all of them."),
  minScore: z.coerce.number().int().min(0).max(100).default(0),
  interest: z.enum(INTEREST_TAGS).optional(),
  availability: z.enum(AVAILABILITY_OPTIONS).optional(),
  hackathon: slug.optional().describe("Only people looking for a team at this hackathon."),
  sort: z.enum(TEAMMATE_SORTS).default("score"),
  cursor: cursor.describe("meta.nextCursor from the previous page."),
  limit: z.coerce.number().int().min(1).max(50).default(12),
  page: page.describe("Deprecated, use cursor. Ignored when cursor is given."),
});

export const recommendationsQuery = z.object({
  skills: listOf(weightedSkill, 10).describe("Replaces the team's needs: slug or slug:weight (1-3), comma-separated."),
  limit,
  target: z.coerce.number().int().min(20).max(100).optional().describe("Score at which a need counts as covered."),
  selfCredit: z.enum(["half", "full"]).default("half").describe("How much a self-rating with no evidence counts."),
});

export const createTeamBody = z.object({
  hackathonId: id,
  name: z.string().trim().min(2).max(60),
  description: z.string().max(500).optional(),
  // A slug, or { slug, priority } with 3 = must have, 2 = important, 1 = nice to have.
  lookingFor: z
    .array(z.union([slug, teamNeed]))
    .max(20)
    .default([])
    .describe(
      `Skills the team needs, as slugs or { slug, priority }. The first ${MAX_LOOKING_FOR} known skills are kept. ` +
        "Anything over that limit or not in the catalog doesn't fail the request: it is listed in `rejected` with the reason.",
    ),
  listed: z.boolean().default(false),
});

export const userIdBody = z.object({ userId: id });

export const inviteAction = z.enum(["accept", "decline", "cancel"]);

export const notificationsQuery = z.object({ cursor, limit, unread: z.enum(["true", "false"]).optional() });
export const markReadBody = z.union([z.object({ all: z.literal(true) }), z.object({ ids: z.array(id).min(1).max(100) })]);
export const preferencesBody = z.object({
  preferences: z
    .array(z.object({ type: z.enum(NOTIFICATION_TYPES), inApp: z.boolean(), email: z.boolean() }))
    .min(1)
    .max(NOTIFICATION_TYPES.length),
});

export const analyzeBody = z.object({ description: z.string().trim().min(MIN_IDEA_LENGTH).max(MAX_IDEA_LENGTH) });

// --- Admin -----------------------------------------------------------------

export const auditLogsQuery = z.object({
  cursor,
  limit,
  actorId: id.optional(),
  entityType: z.enum(["team", "invite", "hackathon", "skill_request", "user", "job", "feedback", "profile"]).optional(),
  entityId: z.string().max(200).optional(),
  action: z.string().max(60).optional(),
});
export const jobsQuery = z.object({ status: z.enum(["PENDING", "RUNNING", "SUCCEEDED", "DEAD", "CANCELLED"]).default("DEAD") });
export const usersQuery = z.object({
  q: z.string().trim().max(100).optional(),
  filter: z.enum(["all", "admins", "suspended"]).default("all"),
  cursor,
  limit,
});
