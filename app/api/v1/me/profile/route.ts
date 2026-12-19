import { getOwnProfile, updateProfile } from "@/lib/profiles";
import { profilePatch } from "@/lib/schemas/domain";
import { ok, parseBody, route } from "@/lib/server/api";

export const GET = route({ access: "onboarded" }, async ({ user }) => ok(await getOwnProfile(user!.id)));

// PATCH: a missing key leaves the field alone, null clears it.
export const PATCH = route({ access: "onboarded" }, async ({ req, user }) => ok(await updateProfile(user!, await parseBody(req, profilePatch))));
