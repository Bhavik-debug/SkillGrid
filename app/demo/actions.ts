"use server";

import { randomUUID } from "node:crypto";

import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";

import { demoLoginEnabled } from "@/lib/config";
import { prisma } from "@/lib/prisma";

const SESSION_MS = 24 * 60 * 60 * 1000;

/**
 * Creates an ordinary database session for a seeded demo account. Refused
 * unless the demo sign-in is on (never in production) and the account is one
 * the seed created: a real person's account can't be entered this way.
 */
export async function signInAsDemo(email: string): Promise<void> {
  if (!demoLoginEnabled()) notFound();
  const user = await prisma.user.findFirst({ where: { email: String(email), isDemo: true, suspendedAt: null }, select: { id: true } });
  if (!user) notFound();

  const sessionToken = randomUUID();
  const expires = new Date(Date.now() + SESSION_MS);
  await prisma.session.create({ data: { sessionToken, userId: user.id, expires } });
  // The names Auth.js reads its own sessions from.
  const https = (await headers()).get("x-forwarded-proto") === "https";
  (await cookies()).set(https ? "__Secure-authjs.session-token" : "authjs.session-token", sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    secure: https,
    path: "/",
    expires,
  });
  redirect("/dashboard");
}
