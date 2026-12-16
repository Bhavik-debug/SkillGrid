import Link from "next/link";
import { redirect } from "next/navigation";

import { signIn } from "@/auth";
import { allowedEmailDomains, demoLoginEnabled, integrations, orgName, orgShortName } from "@/lib/config";
import { getSessionUser } from "@/lib/server/authz";
import { Eyebrow, GoogleIcon, PrimaryButton, SecondaryButton } from "@/app/ui/primitives";
import { EvidenceGrid, GridLegend, type GridRow } from "@/app/ui/EvidenceGrid";
import { cellStyle, type CellLevel } from "@/app/ui/cell-color";
import { GraphBackdrop } from "@/app/landing/GraphBackdrop";

// ── Sample student for the hero grid ──────────────────────────────────
// Columns are the evidence sources; column 0 (Self) is drawn outlined.
// The top rows have a resume, repos or teammates behind them; the bottom rows
// are only claims. That contrast is the pitch.
const COLUMNS = ["Self", "Resume", "GitHub", "Peers"];

const SAMPLE: GridRow[] = [
  { label: "React", cells: [3, 3, 4, 3] },
  { label: "TypeScript", cells: [2, 2, 3, 0] },
  { label: "Python", cells: [3, 2, 2, 4] },
  { label: "SQL", cells: [2, 2, 0, 0] },
  { label: "Docker", cells: [3, 0, 0, 0] },
  { label: "Kubernetes", cells: [2, 0, 0, 0] },
  { label: "Figma", cells: [3, 0, 0, 0] },
];

const SAMPLE_ROWS: GridRow[] = SAMPLE;
const BACKED = SAMPLE.filter((s) => s.cells.slice(1).some((l) => l > 0)).length;
const CLAIMED_ONLY = SAMPLE_ROWS.filter((r) => r.cells.slice(1).every((l) => l === 0)).map((r) => r.label);

// ── What each column means ────────────────────────────────────────────
const SOURCES = [
  {
    column: "Self",
    tone: "warm",
    title: "What you say",
    body: "Your own rating for each skill: just starting, comfortable or confident. It's a fair place to start, so it stays on the grid, but it's drawn as an outline so nobody mistakes it for proof.",
    sample: [1, 2, 3, 4] as CellLevel[],
  },
  {
    column: "Resume",
    tone: "trust",
    title: "What you've written down",
    body: "Upload your resume as a PDF and we match it against a catalog of hundreds of languages, frameworks and tools. Skills it names fill this column.",
    sample: [0, 2, 3, 2] as CellLevel[],
  },
  {
    column: "GitHub",
    tone: "trust",
    title: "What you've shipped",
    body: "Connect your GitHub account and the languages across your repositories count here. Code you actually pushed is harder to overstate than a line on a form.",
    sample: [4, 3, 0, 1] as CellLevel[],
  },
  {
    column: "Peers",
    tone: "trust",
    title: "What teammates saw",
    body: "After a hackathon ends, the people on your team can rate the skills they saw you use. One rating counts a little; two or more teammates make a skill verified.",
    sample: [3, 4, 0, 0] as CellLevel[],
  },
] as const;

// ── How it works (a real sequence, so numbering is earned) ────────────
const steps = (restricted: boolean) => [
  {
    title: "Sign in with your college account",
    body: restricted
      ? `Google sign-in, limited to ${orgShortName()} accounts. No new password, and everyone you meet here is a fellow student.`
      : "Google sign-in. No new password to remember.",
  },
  {
    title: "Build your profile",
    body: "Upload your resume and we pre-fill your skills, or rate them by hand. Add your interests and when you're free. Connect GitHub whenever you like.",
  },
  {
    title: "Find people to build with",
    body: "Look for students with the skills your team is missing, see what backs each one, and team up for the next hackathon or project.",
  },
];

function SignInButton({
  variant = "primary",
  label = "Sign in with your college Google account",
}: {
  variant?: "primary" | "secondary";
  label?: string;
}) {
  const Button = variant === "primary" ? PrimaryButton : SecondaryButton;
  return (
    <form
      action={async () => {
        "use server";
        if (!integrations().google) redirect("/?error=NotConfigured");
        await signIn("google");
      }}
    >
      <Button type="submit">
        <GoogleIcon />
        {label}
      </Button>
    </form>
  );
}

// 2×2 cell mark: three evidence levels and one self-report cell,
// the whole idea in four squares.
function Mark() {
  return (
    <span aria-hidden="true" className="grid grid-cols-2 gap-[2px]">
      <span className="h-[7px] w-[7px] rounded-[1.5px] bg-cell-4" />
      <span className="h-[7px] w-[7px] rounded-[1.5px] bg-cell-2" />
      <span className="h-[7px] w-[7px] rounded-[1.5px] bg-warm" />
      <span className="h-[7px] w-[7px] rounded-[1.5px] bg-cell-3" />
    </span>
  );
}

function SourceCell({ level, tone }: { level: CellLevel; tone: "warm" | "trust" }) {
  return <span className="block h-5 w-5 rounded-[4px]" style={cellStyle(level, tone === "warm")} />;
}

export default async function LandingPage({
  searchParams,
}: PageProps<"/">) {
  // The same check the pages behind it make, or a suspended account would bounce between the two.
  const user = await getSessionUser();
  if (user) redirect(user.onboarded ? "/dashboard" : "/onboarding");
  const { error, deleted } = await searchParams;

  const domains = allowedEmailDomains();
  const org = orgName();
  const orgShort = orgShortName();
  const STEPS = steps(domains.length > 0);

  return (
    <div className="flex flex-1 flex-col bg-bg">
      {/* Header */}
      <header className="border-b border-border bg-bg">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <span className="flex items-center gap-2">
            <Mark />
            <span className="text-[17px] font-bold tracking-tight text-ink">SkillGrid</span>
          </span>
          <div className="flex items-center gap-2 sm:gap-3">
            <SignInButton variant="secondary" label="Sign in" />
          </div>
        </div>
      </header>

      <main className="flex flex-1 flex-col">
        {/* Hero: the thesis on the left, the proof on the right */}
        <section className="bg-graph relative overflow-hidden border-b border-border">
          <GraphBackdrop />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 py-14 sm:px-6 sm:py-20 lg:grid-cols-[1fr_auto] lg:gap-16 lg:py-24">
            <div className="flex max-w-2xl flex-col items-start gap-6">
              <Eyebrow>SkillGrid · hackathon teammate finder for {orgShort} students</Eyebrow>
              <h1 className="font-display text-[2.5rem] font-extrabold leading-[1.02] tracking-tight text-balance text-ink sm:text-6xl">
                Skills you can point to, not just skills you list.
              </h1>
              <p className="max-w-md text-[15px] leading-relaxed text-ink-muted sm:text-base">
                SkillGrid builds your profile from your resume and your GitHub,
                and keeps what you&apos;ve only claimed visibly separate. When
                you look for hackathon teammates, everyone can see which skills
                have something behind them.
              </p>

              {deleted === "1" && (
                <p role="status" className="w-full max-w-md rounded-theme-md border border-border-strong px-4 py-3 text-sm text-ink">
                  Your account and everything in it has been deleted.
                </p>
              )}

              {error === "AccessDenied" && (
                <div
                  role="alert"
                  className="w-full max-w-md rounded-theme-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm leading-relaxed text-ink"
                >
                  <p className="font-semibold text-danger">That account can&apos;t sign in here.</p>
                  <p className="mt-1 text-ink-muted">
                    SkillGrid only accepts college Google accounts
                    {domains.length > 0 && (
                      <>
                        {" "}ending in{" "}
                        <span className="font-mono text-ink">{domains.map((d) => `@${d}`).join(" or ")}</span>
                      </>
                    )}
                    . Sign in again and pick your college account in Google&apos;s
                    account chooser, or add it there if it isn&apos;t listed.
                  </p>
                </div>
              )}

              {error === "Suspended" && (
                <div
                  role="alert"
                  className="w-full max-w-md rounded-theme-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm leading-relaxed text-ink"
                >
                  <p className="font-semibold text-danger">This account is suspended.</p>
                  <p className="mt-1 text-ink-muted">
                    An administrator has paused it, so you can&apos;t sign in for now. Contact the people who run
                    SkillGrid at {orgShort} if you think this is a mistake.
                  </p>
                </div>
              )}

              {error === "NotConfigured" && (
                <p role="alert" className="w-full max-w-md rounded-theme-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-ink">
                  Google sign-in isn&apos;t configured on this server, so nobody can sign in yet. If you run it, set
                  GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.
                </p>
              )}
              {error && error !== "AccessDenied" && error !== "Suspended" && error !== "NotConfigured" && (
                <p role="alert" className="w-full max-w-md rounded-theme-md border border-danger/30 bg-danger/5 px-4 py-3 text-sm text-ink">
                  Sign-in didn&apos;t finish. Please try again.
                </p>
              )}

              <SignInButton />
              {demoLoginEnabled() && (
                <Link href="/demo" className="text-sm font-medium text-ink underline underline-offset-4 hover:text-trust">
                  Use a demo account
                </Link>
              )}
              <p className="-mt-3 text-xs text-ink-muted">
                {domains.length > 0 && `${orgShort} Google accounts only. `}Takes about a minute.
              </p>
            </div>

            <figure className="w-full max-w-md justify-self-center rounded-theme-lg border border-border bg-surface p-5 shadow-[0_1px_0_var(--border)] sm:p-6 lg:justify-self-end">
              <div className="mb-5 flex items-baseline justify-between gap-3 border-b border-border pb-3">
                <Eyebrow>Sample profile</Eyebrow>
                <span className="font-mono text-[11px] text-ink-muted">
                  {BACKED}/{SAMPLE.length} backed
                </span>
              </div>
              <EvidenceGrid
                columns={COLUMNS}
                rows={SAMPLE_ROWS}
                size="lg"
                selfColumn={0}
                animate={false}
                caption="Sample student's skills by evidence source"
              />
              <GridLegend className="mt-5" />
              <figcaption className="mt-4 border-t border-border pt-3 text-sm leading-relaxed text-ink-muted">
                React has a resume line, repos and teammates behind it.{" "}
                {CLAIMED_ONLY.join(", ").replace(/, ([^,]*)$/, " and $1")} are claims so far,
                and the grid says so.
              </figcaption>
            </figure>
          </div>
        </section>

        {/* Plain statement of what the app is and how it uses Google sign-in */}
        <section aria-labelledby="about-heading" className="border-b border-border px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto grid max-w-6xl gap-10 lg:grid-cols-2">
            <div>
              <Eyebrow>About</Eyebrow>
              <h2 id="about-heading" className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                What is SkillGrid?
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                SkillGrid is a free web app, built by students at {org}, that helps {orgShort} students find
                teammates for hackathons. Each student gets a skill profile that
                shows not just the skills they claim, but which of those skills are
                backed by evidence: their resume, their GitHub projects, and
                feedback from past teammates. Students can browse hackathons, look
                for teammates with the skills a project needs, create teams and send
                invitations.
              </p>
            </div>
            <div>
              <Eyebrow>Your Google account</Eyebrow>
              <h2 className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                How SkillGrid uses Google Sign-In
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                SkillGrid uses Google Sign-In only to confirm you are a{" "}
                {orgShort} student and to create your account. It receives your name, email
                address and profile picture, and nothing else: no access to Gmail,
                Drive, Calendar or contacts. Your Google account data is used only to
                run SkillGrid. It is never sold, never used for advertising, and never
                used to train AI models. Details are in our{" "}
                <Link href="/privacy" className="text-ink underline">Privacy Policy</Link> and{" "}
                <Link href="/terms" className="text-ink underline">Terms of Service</Link>.
              </p>
            </div>
          </div>
        </section>

        {/* What each column means */}
        <section aria-labelledby="columns-heading" className="px-4 py-16 sm:px-6 sm:py-24">
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <Eyebrow>The columns</Eyebrow>
              <h2 id="columns-heading" className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                What counts as evidence
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                Each row on your grid is a skill. Each column is a different
                source asked to vouch for it, and a cell only fills in when that
                source has something to show.
              </p>
            </div>

            <div>
              <div className="mt-10 grid grid-cols-1 gap-px overflow-hidden rounded-theme-lg border border-border bg-border sm:grid-cols-2 lg:grid-cols-4">
                {SOURCES.map((src) => (
                  <article key={src.column} className="flex flex-col bg-surface">
                    <header className="flex items-center justify-between gap-2 border-b border-border bg-surface-alt/60 px-5 py-2.5">
                      <h3
                        className={`font-mono text-[11px] font-medium uppercase tracking-[0.14em] ${
                          src.tone === "warm" ? "text-warm-strong" : "text-trust-strong"
                        }`}
                      >
                        {src.column}
                      </h3>
                    </header>
                    <div className="flex flex-1 gap-5 p-5">
                      <div aria-hidden="true" className="flex flex-col gap-1.5 pt-0.5">
                        {src.sample.map((level, j) => (
                          <SourceCell key={j} level={level} tone={src.tone} />
                        ))}
                      </div>
                      <div>
                        <p className="font-semibold text-ink">{src.title}</p>
                        <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">{src.body}</p>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section aria-labelledby="steps-heading" className="border-t border-border bg-surface px-4 py-16 sm:px-6 sm:py-24">
          <div className="mx-auto max-w-6xl">
            <div className="max-w-2xl">
              <Eyebrow>How it works</Eyebrow>
              <h2 id="steps-heading" className="mt-3 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
                From sign-in to a team in three steps
              </h2>
            </div>

            <ol className="mt-10 grid grid-cols-1 gap-8 md:grid-cols-3 md:gap-6">
              {STEPS.map((step, i) => (
                <li key={step.title}>
                  <div className="flex h-full flex-col">
                    <div className="flex items-center gap-3">
                      <span className="font-mono text-xs font-medium text-ink">
                        {i + 1}
                        <span className="text-ink-muted">/{STEPS.length}</span>
                      </span>
                      <span aria-hidden="true" className="flex flex-1 gap-[3px]">
                        {STEPS.map((_, j) => (
                          <span
                            key={j}
                            className={`h-2 flex-1 rounded-[2px] ${j <= i ? "bg-trust" : "bg-cell-0"}`}
                          />
                        ))}
                      </span>
                    </div>
                    <h3 className="mt-5 font-semibold text-ink">{step.title}</h3>
                    <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>

            <div className="mt-12 flex flex-col items-start gap-3 border-t border-border pt-8 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-sm text-ink-muted">Your grid starts empty. One resume upload fills in a whole column.</p>
              <SignInButton />
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-border px-4 py-5 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col gap-2 font-mono text-[11px] text-ink-muted sm:flex-row sm:items-center sm:justify-between">
          <p>SkillGrid · built by students at {org}{domains.length > 0 && " · sign-in limited to college Google accounts"}</p>
          <nav className="flex gap-4">
            <Link href="/privacy" className="hover:text-ink">Privacy Policy</Link>
            <Link href="/terms" className="hover:text-ink">Terms of Service</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}
