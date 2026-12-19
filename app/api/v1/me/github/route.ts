import { disconnectGithub, getGithubStatus, requestGithubSync } from "@/lib/github";
import { kickWorker } from "@/lib/jobs/kick";
import { ok, route } from "@/lib/server/api";

export const GET = route({ access: "user" }, async ({ user }) => ok(await getGithubStatus(user!.id)));

/** Sync now. */
export const POST = route({ access: "user" }, async ({ user }) => {
  await requestGithubSync(user!.id);
  kickWorker();
  return ok(await getGithubStatus(user!.id));
});

export const DELETE = route({ access: "user" }, async ({ user }) => {
  await disconnectGithub(user!.id);
  return ok({ disconnected: true });
});
