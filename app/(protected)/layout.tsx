import { redirect } from "next/navigation";
import { after } from "next/server";

import { prisma } from "@/lib/prisma";
import { touchLastActive } from "@/lib/profiles";
import { getSessionUser } from "@/lib/server/authz";
import { logger } from "@/lib/server/logger";

import { NavBar } from "./NavBar";

// Everything under this route group requires a signed-in, onboarded user.
// Pages inside it can trust that invariant rather than re-checking it.
export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Reads the user row, so a suspended account is turned away even with a live session.
  const user = await getSessionUser();
  if (!user) {
    redirect("/");
  }

  const profile = await prisma.profile.findUnique({
    where: { userId: user.id },
    select: { onboardingCompletedAt: true, user: { select: { isDemo: true } } },
  });
  if (!profile?.onboardingCompletedAt) {
    redirect("/onboarding");
  }
  after(() => touchLastActive(user.id).catch((err) => logger.warn("last-active update failed", { err })));

  return (
    <>
      <NavBar />
      {profile.user.isDemo && (
        <p className="border-b border-border bg-surface-alt px-4 py-2 text-center text-xs text-ink">
          Demo account. The people, teams and evidence you see are made up.
        </p>
      )}
      {children}
    </>
  );
}
