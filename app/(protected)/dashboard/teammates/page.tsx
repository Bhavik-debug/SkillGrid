import type { Metadata } from "next";
import Link from "next/link";

import { auth } from "@/auth";
import { Reveal } from "@/app/ui/motion";
import { Empty } from "@/app/ui/primitives";
import { findTeammates } from "@/lib/discovery";
import { parseTeammateFilters } from "@/lib/discovery-core";
import { orgShortName } from "@/lib/config";
import { prisma } from "@/lib/prisma";
import { findSkillNames } from "@/lib/skill-catalog";
import { myLeadTeams, pendingWithLeadTeams } from "@/lib/teams";
import { InviteButton } from "../InviteButton";
import { TeammateCard } from "../MatchCards";
import { PageHeader } from "../PageHeader";
import { Filters } from "./Filters";
import { IdeaMatcher } from "./IdeaMatcher";

export const metadata: Metadata = {
  title: "Find Teammates",
};

export default async function TeammatesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  // The (protected) layout already guarantees a signed-in, onboarded user.
  const session = (await auth())!;
  const viewerId = session.user!.id!;
  const filters = parseTeammateFilters(await searchParams);

  const [{ items, nextCursor }, hackathons, leadTeams, pendingRows, skillNames] = await Promise.all([
    findTeammates(viewerId, filters),
    prisma.hackathon.findMany({
      where: { endsAt: { gt: new Date() }, visibility: "PUBLISHED" },
      orderBy: { startsAt: "asc" },
      select: { slug: true, name: true },
    }),
    myLeadTeams(viewerId),
    pendingWithLeadTeams(viewerId),
    findSkillNames(filters.skills),
  ]);

  // Teams of the viewer's that already have an open invite or request with each person.
  const pendingByUser = new Map<string, string[]>();
  for (const row of pendingRows) {
    pendingByUser.set(row.userId, [...(pendingByUser.get(row.userId) ?? []), row.teamId]);
  }

  const next = new URLSearchParams();
  for (const s of filters.skills) next.append("skill", s);
  if (filters.interest) next.set("interest", filters.interest);
  if (filters.availability) next.set("availability", filters.availability);
  if (filters.hackathon) next.set("hackathon", filters.hackathon);
  if (filters.minScore) next.set("minScore", String(filters.minScore));
  if (filters.sort !== "score") next.set("sort", filters.sort);
  const firstPage = next.toString();
  if (nextCursor) next.set("cursor", nextCursor);
  const skills = filters.skills.flatMap((slug) => (skillNames.has(slug) ? [{ slug, name: skillNames.get(slug)! }] : []));

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6 sm:py-10">
      <PageHeader
        eyebrow="People"
        title="Find teammates"
        description={`${orgShortName()} students who are building a profile, with the evidence each one has on file.`}
      />

      <IdeaMatcher leadTeams={leadTeams} pendingByUser={Object.fromEntries(pendingByUser)} />

      <Filters key={next.toString()} filters={filters} skills={skills} hackathons={hackathons} />

      {items.length === 0 ? (
        <div className="flex flex-col gap-2">
          <Empty message="No one matches these filters yet." />
          <p className="text-sm text-ink-muted">Try fewer skills or a lower minimum score.</p>
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {items.map((teammate, i) => (
            <li key={teammate.userId}>
              <Reveal delay={Math.min(i, 8) * 0.06} className="h-full">
                <TeammateCard
                  teammate={teammate}
                  action={
                    <InviteButton
                      userId={teammate.userId}
                      teams={leadTeams}
                      pendingTeamIds={pendingByUser.get(teammate.userId) ?? []}
                    />
                  }
                />
              </Reveal>
            </li>
          ))}
        </ul>
      )}

      {(filters.cursor || nextCursor) && (
        <nav aria-label="Pages" className="flex gap-6 font-mono text-sm text-ink-muted">
          {filters.cursor && (
            <Link href={`/dashboard/teammates${firstPage ? `?${firstPage}` : ""}`} className="transition-colors hover:text-trust">
              ← First page
            </Link>
          )}
          {nextCursor && (
            <Link href={`/dashboard/teammates?${next.toString()}`} className="transition-colors hover:text-trust">
              Next page →
            </Link>
          )}
        </nav>
      )}
    </main>
  );
}
