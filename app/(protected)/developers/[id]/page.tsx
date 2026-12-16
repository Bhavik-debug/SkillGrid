import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";

import { auth } from "@/auth";
import { Avatar } from "@/app/ui/Avatar";
import { SafeExternalLink } from "@/app/ui/SafeExternalLink";
import { Empty, Eyebrow, Pill, SectionCard, TrustBadge } from "@/app/ui/primitives";
import { AVAILABILITY_LABELS, DAY_PART_LABELS, type AvailabilityOption, type DayPartOption } from "@/lib/onboarding-options";
import { getPublicProfile, type PublicProfile } from "@/lib/profiles";
import { id as idSchema } from "@/lib/server/schemas";
import { myLeadTeams, pendingWithLeadTeams } from "@/lib/teams";
import { pageUser } from "@/lib/server/page";

import { InviteButton } from "../../dashboard/InviteButton";

type Props = PageProps<"/developers/[id]">;

async function load(params: Props["params"]): Promise<PublicProfile | null> {
  const parsed = idSchema.safeParse((await params).id);
  return parsed.success ? getPublicProfile(parsed.data) : null;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  // Titles are rendered even when the layout redirects, so check the session here too.
  if (!(await auth())?.user?.id) return { title: "Developer" };
  return { title: (await load(params))?.name ?? "Developer not found" };
}

function evidenceText(e: PublicProfile["skills"][number]["evidence"]): string {
  const parts = [
    e.resume > 0 && (e.impliedBy ? `implied by ${e.impliedBy} on their resume` : "named in their resume"),
    e.github > 0 && `${e.github} GitHub ${e.github === 1 ? "repository" : "repositories"}`,
    e.peers > 0 && `rated by teammates`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : "their own rating only";
}

function SkillList({ skills }: { skills: PublicProfile["skills"] }) {
  return (
    <ul className="-my-3 divide-y divide-border">
      {skills.map((s) => (
        <li key={s.slug} className="flex items-center justify-between gap-3 py-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{s.name}</p>
            <p className="text-xs text-ink-muted">{evidenceText(s.evidence)}</p>
          </div>
          <span className="font-mono text-sm tabular-nums text-ink">
            {s.score}
            <span className="text-ink-muted">/100</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default async function DeveloperPage({ params }: Props) {
  // The (protected) layout guarantees a signed-in, onboarded user.
  const { id: viewerId } = await pageUser();
  const profile = await load(params);
  if (!profile) notFound();

  const isMe = profile.id === viewerId;
  const [leadTeams, pendingRows] = isMe ? [[], []] : await Promise.all([myLeadTeams(viewerId), pendingWithLeadTeams(viewerId)]);
  const verified = profile.skills.filter((s) => s.verified);
  const other = profile.skills.filter((s) => !s.verified);
  const schedule = [
    profile.availability && AVAILABILITY_LABELS[profile.availability as AvailabilityOption],
    profile.preferredHours.map((h) => DAY_PART_LABELS[h as DayPartOption]).join(", "),
    profile.timeZone?.replaceAll("_", " "),
  ].filter(Boolean);

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-8 sm:px-6 sm:py-10">
      <header className="flex flex-col gap-5 border-b border-border pb-8 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex min-w-0 items-center gap-5">
          <Avatar name={profile.name} image={profile.image} size="h-16 w-16 text-lg sm:h-20 sm:w-20 sm:text-xl" />
          <div className="min-w-0">
            <Eyebrow>Developer</Eyebrow>
            <h1 className="font-display mt-1 break-words text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{profile.name}</h1>
            <p className="mt-1 text-sm text-ink-muted">
              Evidence score {profile.evidenceScore}/100 · {profile.hackathonsJoined}{" "}
              {profile.hackathonsJoined === 1 ? "hackathon" : "hackathons"} with a team
            </p>
            {profile.isDemo && (
              <p className="mt-2">
                <TrustBadge pending>Demo account, not a real person</TrustBadge>
              </p>
            )}
          </div>
        </div>
        <div className="shrink-0 sm:max-w-xs">
          {isMe ? (
            <Link href="/profile/edit" className="text-sm font-semibold text-trust underline underline-offset-4 hover:text-trust-strong">
              This is how others see you. Edit profile
            </Link>
          ) : (
            <InviteButton
              userId={profile.id}
              teams={leadTeams}
              pendingTeamIds={pendingRows.filter((r) => r.userId === profile.id).map((r) => r.teamId)}
            />
          )}
        </div>
      </header>

      {profile.bio && <p className="max-w-prose whitespace-pre-line break-words text-sm leading-relaxed text-ink">{profile.bio}</p>}

      <div className="grid items-start gap-4 md:grid-cols-2">
        <SectionCard title={`Verified skills (${verified.length})`}>
          {verified.length === 0 ? (
            <Empty message="None yet. GitHub or two teammates can verify a skill." />
          ) : (
            <SkillList skills={verified} />
          )}
        </SectionCard>
        <SectionCard title={`Claimed skills (${other.length})`}>
          {other.length === 0 ? <Empty message="Nothing waiting for more evidence." /> : <SkillList skills={other} />}
        </SectionCard>
      </div>

      <SectionCard title="Working together">
        <dl className="flex flex-col gap-4 text-sm">
          <div>
            <dt className="text-xs text-ink-muted">Availability</dt>
            <dd className="mt-1 text-ink">{schedule.length > 0 ? schedule.join(" · ") : "Not set"}</dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Interests</dt>
            <dd className="mt-1 flex flex-wrap gap-1.5">
              {profile.interests.length > 0 ? profile.interests.map((t) => <Pill key={t}>{t}</Pill>) : "None listed"}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-ink-muted">Projects</dt>
            <dd className="mt-1 flex flex-col gap-1.5">
              {profile.projectLinks.length > 0
                ? profile.projectLinks.map((l) => (
                    <SafeExternalLink key={l} href={l} className="truncate font-mono text-xs text-trust underline underline-offset-4" />
                  ))
                : "None added"}
            </dd>
          </div>
        </dl>
      </SectionCard>
    </main>
  );
}
