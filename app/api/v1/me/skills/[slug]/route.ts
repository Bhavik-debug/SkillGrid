import { skillRatingInput } from "@/lib/schemas/domain";
import { ok, parseBody, pathSegment, route } from "@/lib/server/api";
import { notFound } from "@/lib/server/errors";
import { slug as slugSchema } from "@/lib/server/schemas";
import { recomputeUserScoresSafely } from "@/lib/skill-score";
import { getUserSkills, putUserSkill, removeUserSkill } from "@/lib/user-skills";

type Params = { slug: string };
const NOT_ADDED = "You haven't added that skill.";

function slugOf(params: Params, message: string): string {
  const parsed = slugSchema.safeParse(pathSegment(params.slug));
  if (!parsed.success) throw notFound(message);
  return parsed.data;
}

async function mine(userId: string, slug: string) {
  const skill = (await getUserSkills(userId)).find((s) => s.slug === slug);
  if (!skill) throw notFound(NOT_ADDED);
  return skill;
}

export const GET = route<Params>({ access: "user" }, async ({ user, params }) => ok(await mine(user!.id, slugOf(params, NOT_ADDED))));

/** Adds the skill or changes its rating. */
export const PUT = route<Params>({ access: "user" }, async ({ req, user, params }) => {
  const { level } = await parseBody(req, skillRatingInput);
  const skill = await putUserSkill(user!.id, slugOf(params, "That skill isn't in the catalog."), level);
  if (!skill) throw notFound("That skill isn't in the catalog.");
  await recomputeUserScoresSafely(user!.id, "SELF_RATING_CHANGED");
  return ok(skill);
});

export const DELETE = route<Params>({ access: "user" }, async ({ user, params }) => {
  const { slug } = await mine(user!.id, slugOf(params, NOT_ADDED));
  await removeUserSkill(user!.id, slug);
  await recomputeUserScoresSafely(user!.id, "SELF_RATING_CHANGED");
  return ok({ removed: slug });
});
