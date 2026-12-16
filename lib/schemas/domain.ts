// Request schemas for everything a user or admin can change. Server actions
// and /api/v1 handlers parse with these, and lib/openapi.ts generates the API
// document from the same objects, so the three can't disagree.

import { z } from "zod";

import { DELETE_CONFIRMATION } from "@/lib/account-confirmation";
import { AVAILABILITY_OPTIONS, DAY_PARTS, INTEREST_TAGS } from "@/lib/onboarding-options";
import { MAX_COMMENT_LENGTH, MAX_SKILLS_PER_TEAMMATE } from "@/lib/peer-feedback-core";
import { id, slug } from "@/lib/server/schemas";
import { projectLinks } from "@/lib/schemas/url";
import { SKILL_RATING_LEVELS } from "@/lib/skills";
import { canonicalTimeZone } from "@/lib/time-zones";

export const MAX_BIO_LENGTH = 400;
export const MAX_LOOKING_FOR = 5;

export const ratingLevel = z.enum(SKILL_RATING_LEVELS);

/** Control characters out, ends trimmed, empty becomes null. */
const plainText = (max: number) =>
  z
    .string()
    .max(max, `Keep it under ${max} characters.`)
     
    .transform((s) => s.replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, " ").trim() || null);

/** Any IANA zone or alias, stored under its current name: Asia/Calcutta becomes Asia/Kolkata. */
const timeZone = z
  .string()
  .max(64)
  .transform((tz, ctx) => {
    const zone = canonicalTimeZone(tz);
    if (!zone) ctx.addIssue({ code: "custom", message: "Pick a time zone from the list." });
    return zone ?? z.NEVER;
  });

export const interests = z
  .array(z.string())
  .min(1, "Please select at least one interest.")
  .max(INTEREST_TAGS.length)
  .superRefine((tags, ctx) => {
    for (const tag of tags) {
      if (!(INTEREST_TAGS as readonly string[]).includes(tag)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Unknown interest tag: ${tag.slice(0, 40)}` });
      }
    }
  })
  .transform((tags) => [...new Set(tags)]);

export const availability = z.enum(AVAILABILITY_OPTIONS, {
  error: "Please select your availability.",
});

export const onboardingInput = z.object({ interestTags: interests, availability, projectLinks });

/** PATCH semantics: a missing key leaves the field alone, null clears it. */
export const profilePatch = z
  .object({
    bio: plainText(MAX_BIO_LENGTH).nullable(),
    interestTags: interests,
    availability,
    timeZone: timeZone.nullable(),
    preferredHours: z
      .array(z.enum(DAY_PARTS))
      .max(DAY_PARTS.length)
      .transform((h) => DAY_PARTS.filter((p) => h.includes(p))),
    projectLinks,
  })
  .partial()
  .strict()
  .refine((p) => Object.keys(p).length > 0, "Nothing to change.");
export type ProfilePatch = z.infer<typeof profilePatch>;

export const skillRatingInput = z.object({ level: ratingLevel }).strict();

export const skillRequestInput = z
  .object({ name: z.string().trim().min(1).max(60), level: ratingLevel, note: z.string().trim().max(200).optional() })
  .strict();

export const feedbackInput = z
  .object({
    toUserId: id,
    ratings: z
      .array(z.object({ slug, rating: z.number().int().min(1).max(5) }).strict())
      .min(1, "Rate at least one skill.")
      .max(MAX_SKILLS_PER_TEAMMATE, `You can rate at most ${MAX_SKILLS_PER_TEAMMATE} skills per teammate.`),
    comment: z.string().max(MAX_COMMENT_LENGTH, `Comments can be at most ${MAX_COMMENT_LENGTH} characters.`).nullish(),
  })
  .strict();

export const feedbackRequest = feedbackInput.extend({ hackathon: slug });

/** A skill a team needs and how much: 3 must have, 2 important, 1 nice to have. */
export const teamNeed = z.object({ slug, priority: z.number().int().min(1).max(3).default(2) }).strict();
export const teamNeeds = z.array(teamNeed).max(20);

export const deleteAccountInput = z
  .object({ confirm: z.string().trim().toLowerCase().pipe(z.literal(DELETE_CONFIRMATION, { error: `Type "${DELETE_CONFIRMATION}" to confirm.` })) })
  .strict();

// --- Admin -----------------------------------------------------------------

const isoDate = z.string().datetime({ offset: true, message: "Use an ISO 8601 date and time with an offset." });

export const hackathonInput = z
  .object({
    name: z.string().trim().min(3).max(80),
    slug: slug.optional(),
    startsAt: isoDate,
    endsAt: isoDate,
    teamSizeMin: z.number().int().min(1).max(8),
    teamSizeMax: z.number().int().min(1).max(8),
    location: z.string().trim().max(120).nullish(),
    url: z.string().trim().max(300).nullish(),
  })
  .strict();

export const hackathonVisibility = z.object({ visibility: z.enum(["PUBLISHED", "HIDDEN"]) }).strict();

export const skillRequestDecision = z.discriminatedUnion("decision", [
  z
    .object({
      decision: z.literal("approve"),
      name: z.string().trim().min(1).max(60),
      slug: slug.optional(),
      category: z.enum(["LANGUAGE", "FRAMEWORK", "LIBRARY", "TOOL", "PLATFORM", "DATABASE", "DESIGN", "CONCEPT", "OTHER"]),
      aliases: z.array(z.string().trim().min(1).max(60)).max(20).default([]),
      strictMatch: z.boolean().default(false),
    })
    .strict(),
  z.object({ decision: z.literal("merge"), target: slug, addAlias: z.boolean().default(true) }).strict(),
  z.object({ decision: z.literal("reject"), reason: z.string().trim().min(3, "Give a short reason.").max(300) }).strict(),
]);

export const userAdminPatch = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set_role"), role: z.enum(["USER", "ADMIN"]) }).strict(),
  z.object({ action: z.literal("suspend"), reason: z.string().trim().min(3, "Give a short reason.").max(300) }).strict(),
  z.object({ action: z.literal("reinstate") }).strict(),
]);
export type UserAdminPatch = z.infer<typeof userAdminPatch>;

/** First problem in a failed parse, worded for a form. */
export function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the form and try again.";
}
