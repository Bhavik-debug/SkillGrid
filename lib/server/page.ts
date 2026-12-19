// Guards for pages. Every page calls one itself: a layout can't protect the
// pages inside it, because Next.js renders both at once and lets a client ask
// for a page without its layout.

import { cache } from "react";
import { notFound, redirect } from "next/navigation";

import { getSessionUser, type SessionUser } from "@/lib/server/authz";

const currentUser = cache(getSessionUser); // once per request

/** The signed-in, onboarded member. Sends everyone else where they belong. */
export async function pageUser(): Promise<SessionUser> {
  const user = await currentUser();
  if (!user) redirect("/");
  if (!user.onboarded) redirect("/onboarding");
  return user;
}

/** The signed-in admin. A 404 for anyone else, so the page isn't advertised. */
export async function pageAdmin(): Promise<SessionUser> {
  const user = await currentUser();
  if (user?.role !== "ADMIN") notFound();
  return user;
}
