import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { Eyebrow, Pill, buttonBase, secondaryButtonClass } from "@/app/ui/primitives";
import { feedbackClosesAt, feedbackWindow, feedbackWindowDays } from "@/lib/peer-feedback-core";
import { loadFeedbackForm } from "@/lib/peer-feedback";
import { prisma } from "@/lib/prisma";
import { pageUser } from "@/lib/server/page";

import { formatIst } from "../../format";
import { FeedbackFlow } from "./FeedbackForm";

export const metadata: Metadata = { title: "Peer feedback" };

const DAY_MS = 24 * 60 * 60 * 1000;

export default async function FeedbackPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ to?: string | string[] }>;
}) {
  const { id: userId } = await pageUser();
  const { slug } = await params;
  const { to } = await searchParams;

  const hackathon = await prisma.hackathon.findUnique({
    where: { slug },
    select: { id: true, name: true, endsAt: true },
  });
  if (!hackathon) notFound();

  const hackathonHref = `/hackathons/${slug}`;
  const now = new Date();
  const window = feedbackWindow(hackathon.endsAt, now);
  const closesAt = feedbackClosesAt(hackathon.endsAt);
  const daysLeft = Math.max(1, Math.ceil((closesAt.getTime() - now.getTime()) / DAY_MS));

  const membership = await prisma.teamMember.findUnique({
    where: { hackathonId_userId: { hackathonId: hackathon.id, userId } },
    select: { teamId: true, team: { select: { name: true } } },
  });

  let body: React.ReactNode;
  if (!membership) {
    body = (
      <Notice
        title="Nothing to rate here"
        text="You were not on a team in this hackathon, so there is no feedback to give."
        hackathonHref={hackathonHref}
      />
    );
  } else if (window !== "open") {
    body = (
      <Notice
        title={window === "not-open" ? "Feedback isn't open yet" : "Feedback has closed"}
        text={
          window === "not-open"
            ? `Feedback opens when the hackathon ends (${formatIst(hackathon.endsAt)}) and stays open for ${feedbackWindowDays()} days.`
            : `The feedback window closed on ${formatIst(closesAt)}.`
        }
        hackathonHref={hackathonHref}
      />
    );
  } else {
    const cards = await loadFeedbackForm(userId, hackathon.id, membership.teamId);

    body =
      cards.length === 0 ? (
        <Notice
          title="No teammates to rate"
          text="You were the only member of your team, so there is no one to give feedback to."
          hackathonHref={hackathonHref}
        />
      ) : (
        <FeedbackFlow
          hackathonSlug={slug}
          hackathonHref={hackathonHref}
          mates={cards}
          initialMateId={typeof to === "string" ? to : null}
        />
      );
  }

  return (
    <main className="mx-auto flex w-full max-w-5xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-4">
        <nav aria-label="Breadcrumb">
          <ol className="flex flex-wrap items-center gap-1.5 font-mono text-xs text-ink-muted">
            <li>
              <Link href="/hackathons" className="rounded-theme-sm transition-colors hover:text-trust">
                Hackathons
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li className="min-w-0">
              <Link href={hackathonHref} className="block max-w-[16rem] truncate rounded-theme-sm transition-colors hover:text-trust">
                {hackathon.name}
              </Link>
            </li>
            <li aria-hidden="true">/</li>
            <li aria-current="page" className="text-ink">
              Peer feedback
            </li>
          </ol>
        </nav>

        <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-3">
              <Eyebrow>Peer feedback</Eyebrow>
              {membership && window === "open" && (
                <Pill tone="warm">
                  {daysLeft} {daysLeft === 1 ? "day" : "days"} left
                </Pill>
              )}
            </div>
            <h1 className="font-display mt-2 text-3xl font-bold tracking-tight text-ink sm:text-4xl">{hackathon.name}</h1>
            {membership && window === "open" && (
              <p className="mt-2 max-w-xl text-sm text-ink-muted">
                Rate how each teammate on <span className="font-medium text-ink">{membership.team.name}</span> actually
                performed on the skills they list. Your ratings become peer evidence on their skill grid. You can edit
                them until <span className="font-mono text-xs">{formatIst(closesAt)}</span>.
              </p>
            )}
          </div>
          <Link href={hackathonHref} className={`${buttonBase} ${secondaryButtonClass} w-fit shrink-0`}>
            ← Back to hackathon
          </Link>
        </div>
      </header>

      {body}
    </main>
  );
}

function Notice({ title, text, hackathonHref }: { title: string; text: string; hackathonHref: string }) {
  return (
    <section className="flex flex-col items-start gap-4 rounded-theme-lg border border-dashed border-border-strong bg-surface p-6 sm:p-8">
      <span aria-hidden="true" className="flex gap-[3px]">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-3 w-3 rounded-[3px] border border-dashed border-border-strong" />
        ))}
      </span>
      <div>
        <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
        <p className="mt-1 max-w-lg text-sm text-ink-muted">{text}</p>
      </div>
      <div className="flex flex-wrap gap-3">
        <Link href={hackathonHref} className={`${buttonBase} ${secondaryButtonClass}`}>
          Back to hackathon
        </Link>
        <Link href="/dashboard" className={`${buttonBase} ${secondaryButtonClass}`}>
          Go to dashboard
        </Link>
      </div>
    </section>
  );
}
