import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { SafeExternalLink } from "@/app/ui/SafeExternalLink";
import { Eyebrow, Pill, buttonBase, primaryButtonClass, secondaryButtonClass } from "@/app/ui/primitives";
import { feedbackWindow } from "@/lib/peer-feedback-core";
import { findSkillNames } from "@/lib/skill-catalog";
import { prisma } from "@/lib/prisma";
import { getHackathonView } from "@/lib/teams";
import { pageUser } from "@/lib/server/page";

import { needsForView } from "../../teams/needs";
import { PHASE_LABEL, formatIst, originLine } from "../format";
import { MemberControls } from "./MemberControls";
import { Recommendations } from "./Recommendations";
import { TeamPanel } from "./TeamPanel";

export async function generateMetadata({ params }: PageProps<"/hackathons/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const h = await prisma.hackathon.findFirst({ where: { slug, visibility: { not: "PENDING" } }, select: { name: true } });
  return { title: h?.name ?? "Hackathon not found" };
}

export default async function HackathonPage({ params, searchParams }: PageProps<"/hackathons/[slug]">) {
  const { id: userId } = await pageUser();
  const [{ slug }, { self }] = await Promise.all([params, searchParams]);
  // The (protected) layout guarantees a signed-in, onboarded user.
  const view = await getHackathonView(userId, slug);
  if (!view) notFound();

  const { hackathon, myTeam, lookingForTeam, phase } = view;
  const feedbackOpen = feedbackWindow(hackathon.endsAt, new Date()) === "open";
  const skillNames = myTeam ? await findSkillNames(myTeam.lookingFor) : new Map<string, string>();

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-4">
        <Link
          href="/hackathons"
          className="w-fit rounded-theme-sm font-mono text-xs text-ink-muted transition-colors hover:text-trust"
        >
          ← Hackathons
        </Link>
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <Eyebrow>Hackathon</Eyebrow>
            <Pill tone={phase === "running" ? "trust" : phase === "upcoming" ? "warm" : "neutral"}>
              {PHASE_LABEL[phase]}
            </Pill>
          </div>
          <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-ink sm:text-4xl">{hackathon.name}</h1>
          <p className="mt-2 font-mono text-xs text-ink-muted">
            {formatIst(hackathon.startsAt)} to {formatIst(hackathon.endsAt)}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            Teams of {hackathon.teamSizeMin} to {hackathon.teamSizeMax}
            {originLine(hackathon) && <> · {originLine(hackathon)}</>}
          </p>
          {hackathon.url && (
            <SafeExternalLink
              href={hackathon.url}
              className="mt-2 inline-block rounded-theme-sm text-sm font-medium text-trust-strong underline-offset-2 hover:underline"
            >
              Official page and registration ↗
            </SafeExternalLink>
          )}
        </div>
        {phase === "ended" && myTeam && (
          <div className="flex flex-wrap items-center gap-3 rounded-theme-lg border border-border bg-surface p-4">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-ink">Peer feedback</p>
              <p className="text-xs text-ink-muted">
                {feedbackOpen
                  ? "Rate your teammates' skills. It becomes peer evidence on their grid."
                  : "The feedback window for this hackathon has closed."}
              </p>
            </div>
            <Link
              href={`/hackathons/${hackathon.slug}/feedback`}
              className={`${buttonBase} ${feedbackOpen ? primaryButtonClass : secondaryButtonClass} w-fit`}
            >
              {feedbackOpen ? "Give feedback →" : "View"}
            </Link>
          </div>
        )}
      </header>

      <TeamPanel
        hackathon={{ ...hackathon, phase }}
        lookingForTeam={lookingForTeam}
        myTeam={myTeam && { ...myTeam, needs: needsForView(myTeam, skillNames) }}
      />

      {myTeam && phase !== "ended" && myTeam.role === "LEAD" && (
        <MemberControls teamId={myTeam.id} slug={hackathon.slug} members={myTeam.members} viewerId={userId} />
      )}
      {myTeam && phase !== "ended" && (
        <Recommendations
          viewerId={userId}
          slug={hackathon.slug}
          fullSelfCredit={self === "full"}
          team={{ id: myTeam.id, name: myTeam.name, role: myTeam.role, hackathonName: hackathon.name }}
        />
      )}
    </main>
  );
}
