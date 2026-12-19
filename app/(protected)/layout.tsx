import { after } from "next/server";

import { prisma } from "@/lib/prisma";
import { touchLastActive } from "@/lib/profiles";
import { logger } from "@/lib/server/logger";
import { pageUser } from "@/lib/server/page";

import { NavBar } from "./NavBar";

// Everything under this route group is for signed-in, onboarded members. Pages
// call pageUser() too: this layout alone doesn't protect them (lib/server/page.ts).
export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const user = await pageUser();
  const { isDemo } = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { isDemo: true } });
  after(() => touchLastActive(user.id).catch((err) => logger.warn("last-active update failed", { err })));

  return (
    <>
      <NavBar />
      {isDemo && (
        <p className="border-b border-border bg-surface-alt px-4 py-2 text-center text-xs text-ink">
          Demo account. The people, teams and evidence you see are made up.
        </p>
      )}
      {children}
    </>
  );
}
