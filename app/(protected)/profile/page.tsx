import type { Metadata } from "next";
import Link from "next/link";

import { auth } from "@/auth";
import { prisma } from "@/lib/prisma";
import { loadSkillGrid } from "@/lib/evidence";
import { githubConfigured } from "@/lib/config";
import { getGithubStatus } from "@/lib/github";
import { AVAILABILITY_LABELS, DAY_PART_LABELS } from "@/lib/onboarding-options";
import { getReceivedFeedback } from "@/lib/peer-feedback";
import { listResumes } from "@/lib/resumes";

import { Avatar } from "@/app/ui/Avatar";
import { ConnectGithubButton, GithubConnectionBanner } from "@/app/ui/ConnectGithubButton";
import { GridLegend } from "@/app/ui/EvidenceGrid";
import { SafeExternalLink } from "@/app/ui/SafeExternalLink";
import { ExpandableEvidenceGrid } from "@/app/ui/ExpandableEvidenceGrid";
import { Reveal } from "@/app/ui/motion";
import { Empty, Eyebrow, Pill, SectionCard, TrustBadge, buttonBase, secondaryButtonClass } from "@/app/ui/primitives";
import { pageUser } from "@/lib/server/page";

import { GithubControls } from "./GithubControls";

export const metadata: Metadata = {
  title: "Profile",
};

const DATE_FORMAT: Intl.DateTimeFormatOptions = { year: "numeric", month: "short", day: "numeric" };

export default async function ProfilePage({
  searchParams,
}: {
  searchParams: Promise<{ github?: string; reason?: string }>;
}) {
  // The (protected) layout already guarantees a signed-in, onboarded user
  // (i.e. a Profile row with onboardingCompletedAt set exists).
  const { id: userId } = await pageUser();
  const session = (await auth())!;
  const { github: githubStatus, reason } = await searchParams;

  const [profileOrNull, resumes, github, received] = await Promise.all([
    prisma.profile.findUnique({ where: { userId } }),
    listResumes(userId),
    getGithubStatus(userId),
    getReceivedFeedback(userId),
  ]);
  const profile = profileOrNull!;
  const activeResume = resumes.find((r) => r.active) ?? null;
  const githubReady = github !== null && github.lastSyncedAt !== null;
  const raters = Math.max(0, ...received.skills.map((s) => s.raters));

  const { grid } = await loadSkillGrid(userId, profile.activeResumeId);

  const name = session.user?.name ?? session.user?.email ?? "Your profile";
  const email = session.user?.email ?? "";
  const image = session.user?.image ?? null;

  return (
    <main className="mx-auto flex w-full max-w-4xl flex-col gap-8 px-4 py-10 sm:px-6 sm:py-12">
      <GithubConnectionBanner status={githubStatus} reason={reason} />

      {/* ── Identity ───────────────────────────────────────────── */}
      <header className="flex flex-col gap-5 border-b border-border pb-8 sm:flex-row sm:items-end sm:justify-between">
        <div className="flex min-w-0 items-center gap-5">
          <Avatar name={name} image={image} size="h-16 w-16 text-lg sm:h-20 sm:w-20 sm:text-xl" />
          <div className="min-w-0">
            <Eyebrow>Evidence record</Eyebrow>
            <h1 className="font-display mt-1 truncate text-3xl font-semibold tracking-tight sm:text-4xl">{name}</h1>
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-xs text-ink-muted">
              {email && <span className="truncate">{email}</span>}
              {github && !github.demo && (
                <SafeExternalLink href={`https://github.com/${encodeURIComponent(github.username)}`} className="rounded-theme-sm text-ink hover:text-trust">
                  github.com/{github.username}
                </SafeExternalLink>
              )}
            </p>
          </div>
        </div>
        <ul aria-label="Evidence on file" className="flex flex-wrap gap-2 sm:justify-end">
          <li>
            <TrustBadge pending={!activeResume}>{activeResume ? "Resume on file" : "No resume"}</TrustBadge>
          </li>
          <li>
            <TrustBadge pending={!githubReady}>
              {github?.demo ? "Demo GitHub data" : githubReady ? "GitHub linked" : github ? "GitHub syncing" : "GitHub not linked"}
            </TrustBadge>
          </li>
          <li>
            <TrustBadge pending={received.skills.length === 0}>
              {received.skills.length === 0 ? "No peer ratings" : `${received.skills.length} peer-rated`}
            </TrustBadge>
          </li>
        </ul>
      </header>

      {/* ── Skill evidence grid ────────────────────────────────── */}
      <Reveal>
        <section aria-labelledby="skills-heading" className="rounded-theme-lg border border-border bg-surface">
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-5 py-3">
            <h2 id="skills-heading">
              <Eyebrow>Skills × evidence</Eyebrow>
            </h2>
            <div className="flex items-center gap-3">
              {grid.rows.length > 0 && (
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {grid.backedCount} of {grid.rows.length} backed by evidence
                </span>
              )}
              <Link
                href="/profile/skills"
                className="rounded-theme-sm text-xs font-semibold text-trust underline underline-offset-4 hover:text-trust-strong"
              >
                Edit skills
              </Link>
            </div>
          </div>
          <div className="bg-graph p-5 sm:p-6">
            {grid.rows.length > 0 ? (
              <ExpandableEvidenceGrid
                columns={grid.columns}
                rows={grid.rows}
                selfColumn={grid.selfColumn}
                size="lg"
                caption="Your skills against each evidence source: self-rating, resume, GitHub and peers"
              />
            ) : (
              <Empty message="No skills yet. Add some, upload a resume or connect GitHub and they'll appear here." />
            )}
          </div>
          <div className="flex flex-col gap-2 border-t border-border px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
            <GridLegend />
            <Link href="/profile/grid" className="text-xs font-semibold text-trust underline underline-offset-4 hover:text-trust-strong">
              How your scores are calculated
            </Link>
          </div>
        </section>
      </Reveal>

      {/* ── Details ledger ─────────────────────────────────────── */}
      <section aria-labelledby="details-heading" className="rounded-theme-lg border border-border bg-surface">
        <div className="flex items-baseline justify-between gap-3 border-b border-border px-5 py-3">
          <h2 id="details-heading">
            <Eyebrow>Details</Eyebrow>
          </h2>
          <Link href="/profile/edit" className="rounded-theme-sm text-xs font-semibold text-trust underline underline-offset-4 hover:text-trust-strong">
            Edit profile
          </Link>
        </div>
        <dl className="divide-y divide-border">
          {profile.bio && (
            <LedgerRow label="Bio">
              <p className="max-w-prose text-sm leading-relaxed">{profile.bio}</p>
            </LedgerRow>
          )}
          <LedgerRow label="Availability">
            {profile.availability ? (
              <span className="text-sm">
                {[
                  AVAILABILITY_LABELS[profile.availability],
                  profile.preferredHours.map((h) => DAY_PART_LABELS[h]).join(", "),
                  profile.timeZone?.replaceAll("_", " "),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            ) : (
              <Empty message="Not set" />
            )}
          </LedgerRow>
          <LedgerRow label="Interests">
            {profile.interestTags.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {profile.interestTags.map((tag) => (
                  <Pill key={tag}>{tag}</Pill>
                ))}
              </div>
            ) : (
              <Empty message="No interests selected" />
            )}
          </LedgerRow>
          <LedgerRow label="Projects">
            {profile.projectLinks.length > 0 ? (
              <ul className="flex flex-col gap-1.5">
                {profile.projectLinks.map((link) => (
                  <li key={link} className="min-w-0">
                    <SafeExternalLink
                      href={link}
                      className="block truncate rounded-theme-sm font-mono text-xs text-trust underline decoration-border-strong underline-offset-4 hover:decoration-trust"
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <Empty message="No projects added" />
            )}
          </LedgerRow>
        </dl>
      </section>

      {/* ── Evidence sources ───────────────────────────────────── */}
      <SectionCard title="Evidence sources">
        <ul className="-my-3 divide-y divide-border">
          <SourceRow
            done={activeResume !== null}
            name="Resume"
            detail={
              activeResume ? (
                <span className="font-mono">
                  <span className="text-ink">{activeResume.filename}</span> · uploaded{" "}
                  {new Date(activeResume.uploadedAt).toLocaleDateString("en-GB", DATE_FORMAT)}
                </span>
              ) : (
                "Upload a PDF resume and the skills it names are added as evidence."
              )
            }
            action={
              <Link href="/profile/resume" className={`${buttonBase} ${secondaryButtonClass} px-3 py-1.5 text-xs`}>
                {resumes.length > 0 ? "Manage resumes" : "Upload a resume"}
              </Link>
            }
          />
          <SourceRow
            done={githubReady}
            name="GitHub"
            detail={
              github ? (
                <span>
                  <span className="font-mono text-ink">@{github.username}</span>
                  {github.demo && " · made-up demo data, not a real GitHub account"}
                  {githubReady &&
                    ` · ${github.repoCount} ${github.repoCount === 1 ? "repo" : "repos"} read · ${github.skillCount} ${github.skillCount === 1 ? "skill" : "skills"} matched · last synced ${new Date(github.lastSyncedAt!).toLocaleDateString("en-GB", DATE_FORMAT)}`}
                  {(github.status === "PENDING" || github.status === "SYNCING") && " · syncing now"}
                  {github.status === "FAILED" && <span className="block text-danger">{github.error ?? "The last sync failed."}</span>}
                </span>
              ) : (
                "Connect GitHub and the languages and topics in your own repositories count as evidence."
              )
            }
            action={
              github ? (
                !github.demo && <GithubControls busy={github.status === "PENDING" || github.status === "SYNCING"} />
              ) : (
                <ConnectGithubButton configured={githubConfigured()} returnTo="/profile" variant="primary" className="px-3 py-1.5 text-xs" />
              )
            }
          />
          <SourceRow
            done={received.skills.length > 0}
            name="Peers"
            detail={
              received.skills.length > 0
                ? `${received.skills.length} ${received.skills.length === 1 ? "skill" : "skills"} rated, by up to ${raters} ${raters === 1 ? "teammate" : "teammates"} each.`
                : "After a hackathon ends, the people on your team can rate the skills they saw you use."
            }
            action={
              <Link href="/profile/feedback" className={`${buttonBase} ${secondaryButtonClass} px-3 py-1.5 text-xs`}>
                View feedback
              </Link>
            }
          />
        </ul>
      </SectionCard>
    </main>
  );
}

function LedgerRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1.5 px-5 py-4 sm:grid-cols-[9rem_1fr] sm:gap-4">
      <dt className="pt-0.5 font-mono text-[11px] uppercase tracking-[0.12em] text-ink-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

function SourceRow({
  done,
  name,
  detail,
  action,
}: {
  done: boolean;
  name: string;
  detail: React.ReactNode;
  action?: React.ReactNode;
}) {
  return (
    <li className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span
          aria-hidden="true"
          className={`mt-1 h-3 w-3 shrink-0 rounded-[3px] ${
            done ? "bg-trust" : "border border-border-strong"
          }`}
        />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-ink">
            {name}
            <span className="sr-only">{done ? " (on file)" : " (not on file)"}</span>
          </p>
          <p className="mt-0.5 break-words text-xs text-ink-muted">{detail}</p>
        </div>
      </div>
      {action && <div className="shrink-0 pl-6 sm:pl-0">{action}</div>}
    </li>
  );
}
