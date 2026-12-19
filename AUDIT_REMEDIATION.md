# Audit remediation report

What was done about the audit of 16 December 2026, on the branch `feat/audit-remediation`.
Nothing has been pushed or deployed. A second round, on 17 December, fixed eight remaining defects
and tested eleven flows end to end; it comes first below.

## Summary

- All 13 reported bugs are fixed. Eleven of the twelve gaps are closed; E-11 (email) works
  behind configuration and has never sent a real message.
- The main journeys run in a real browser against a production build: onboarding, resume,
  GitHub, teams, recommendations, invitations, feedback, admin review and account deletion.
- **Four things only a real account can prove have not been tried live**: Google sign-in,
  GitHub's OAuth and API, email delivery, and Vercel Blob storage. See
  [What was mocked or blocked](#what-was-mocked-or-blocked).
- The work found one serious hole the audit missed, and an outdated Next.js with
  published critical advisories. Both are fixed. See [Found along the way](#found-along-the-way).

## Verification

Run on Windows 11, Node 24.15 and PostgreSQL 16 in Docker, after the last change to the code.

| Check | Result |
|---|---|
| `npm run typecheck`, `npm run lint` | Clean |
| Unit tests | 407 of 407 passed, 40 files |
| Integration tests, real PostgreSQL | 222 of 222 passed, 26 files |
| Browser tests, Chromium on a production build (`next start`) | 33 of 33 passed, 9 files |
| `next build` | Passed (it is part of the browser run) |
| Every page as a seeded member and a seeded admin | No console, hydration or server error |
| `/api/v1/health`, `/api/v1/ready` | 200 |
| Migrations on an empty database, then drift check | 12 applied, no difference |
| New migration on a copy of the development database | Row counts unchanged, apart from one audit entry and Prisma's own record |
| `npm audit --omit=dev` | 0 vulnerabilities |

Before any of this work there were 287 unit and 124 integration tests, and no browser tests.

**Not run:** the Docker image build, because the disk was nearly full, and the GitHub Actions
workflow, because nothing was pushed. The fresh-clone check from the first round was not repeated.

## Second round: remaining defects

| ID | Status | What changed | Covered by |
|---|---|---|---|
| F-01 Implied skills shown as named | Fixed | The skill it follows from is carried through the profile, grid, score explanation and API: "implied by React on their resume" | `skill-grid`, `skill-suggestions`, `integration/verification`, `e2e/onboarding` |
| F-02 "Git" from a GitHub link | Fixed | Web and email addresses are ignored, and "GitHub" no longer counts as Git. A migration removes the false entries already stored and logs each one | `resume-matcher`, `integration/verification`, `e2e/onboarding` |
| F-03 Raw UTC in notifications | Fixed | Times are stored as ISO and shown in the reader's zone; emails use the profile's zone. Older notifications display correctly too | `local-time`, `integration/notification-events`, `e2e/settings` |
| F-04 OCR promised without OCR | Fixed | The upload pages mention OCR only when it is configured. Otherwise they say scans can't be read, and a scan fails with that reason | `integration/resumes`, `e2e/settings`, `e2e/onboarding` |
| F-05 Time-zone list | Fixed | Searchable picker that starts at the browser's zone. Old names are accepted and saved under the current one; a migration renames stored values | `time-zones`, `integration/verification`, `e2e/settings` |
| F-06 `lookingFor` limit | Fixed | The contract now states the rule: up to 20 accepted, the first five known skills kept, the rest returned in `rejected` with a reason | `openapi`, `integration/verification` |
| F-07 Request ids | Fixed | Exactly one `x-request-id` on pages, redirects, 404s and API responses, and in the logs. Static files have none | `proxy`, `e2e/headers` |
| F-08 Production CSP | Confirmed | No `unsafe-eval`, and no `unsafe-inline` for scripts, on seven pages under `next start` | `proxy`, `e2e/headers` |

## Second round: eleven flows

| # | Flow | Result | Proof |
|---|---|---|---|
| 1 | Demo seed | Pass, after a fix: a second run left extra job and audit rows | `integration/seed` |
| 2 | Invites and join requests | Pass | `e2e/teams`, `e2e/journey`, `integration/invites`, `teams`, `team-lifecycle` |
| 3 | Notifications | Pass | `integration/notification-events`, `notifications` |
| 4 | Peer feedback | Pass | `integration/verification`, `feedback`, `api-v1-writes`, `e2e/journey` |
| 5 | Recommendations from the seeded pool | Pass | `integration/seed`, `recommendations`, `team-formation-core` |
| 6 | Admin console | Pass | `e2e/admin`, `e2e/pages`, `integration/api-matrix` |
| 7 | Account deletion | Pass | `integration/verification`, `api-v1-writes`, `e2e/account` |
| 8 | Authorization between members, API and server actions | Pass | `integration/isolation`, `api-matrix` |
| 9 | Onboarding hydration, every step of both paths | Pass | `e2e/onboarding` |
| 10 | GitHub sync | Pass, against a fake GitHub | `integration/github`, `verification`, `github-skills` |
| 11 | Background jobs | Pass | `integration/jobs`, `jobs-core`, `e2e/admin` |

These tests also turned up two smaller faults, both fixed: the audit log didn't record who accepted an invitation,
and a unit test could start a worker on the database in `.env`. Unit tests now get an address that can't exist.

## Bugs

| ID | Status | What was wrong, what changed | Main files | Covered by |
|---|---|---|---|---|
| BUG-01 | Fixed | The upload went to Vercel Blob before anything was read, so without `BLOB_READ_WRITE_TOKEN` every valid resume failed. Uploads now go to Blob or local disk and are read by a job. Failures give the reason, a reference and a retry | `lib/resumes.ts`, `lib/storage.ts`, `lib/resume-matcher.ts`, `lib/jobs/` | `integration/resumes`, `e2e/journey`, `e2e/account` |
| BUG-02 | Fixed | One http(s)-only link schema for actions and API. The migration removes unsafe links and records each in the audit log. Links render through one safe component | `lib/schemas/url.ts`, `app/ui/SafeExternalLink.tsx`, migration | `url`, `integration/api-v1-writes`; cleanup checked by hand (above) |
| BUG-03 | Fixed | Links are checked while typing, with a remove button per row | `app/ui/ProjectLinksEditor.tsx` | `e2e/journey`, `e2e/account` |
| BUG-04 | Fixed | No GitHub credentials were set. The page now says so instead of offering Connect, and every failure has its own message | `lib/github-oauth.ts`, `lib/github-errors.ts`, `app/ui/ConnectGithubButton.tsx` | `integration/github` |
| BUG-05 | Fixed | The server decides the first step and passes it down | `app/onboarding/page.tsx`, `OnboardingWizard.tsx` | `e2e/journey` fails on any script error |
| BUG-06 | Fixed | Choosing another file clears the old error | `app/ui/use-resume-upload.ts` | Shared upload code; no test for this exact sequence |
| BUG-07 | Fixed | `meta.total` is the number of matches | `app/api/v1/skills/route.ts` | `integration/api-v1-writes` |
| BUG-08 | Fixed | Unknown user gives 404, unknown invite action 422 | `app/api/v1/invites`, `lib/teams.ts` | `integration/api-v1-writes`, `integration/api-matrix` |
| BUG-09 | Fixed | One label map for interests | `lib/onboarding-options.ts` | Browser sweep; no dedicated test |
| BUG-10 | Fixed | Skill chips with a limit of five replace the text box; the server reports what it rejected | `app/ui/skill-picker/SkillChips.tsx`, `lib/teams.ts` | `integration/teams`, `e2e/journey` |
| BUG-11 | Fixed | History is written when the score changes, with a reason. Changes within 10 minutes share a row, which disappears if they cancel out | `lib/skill-score.ts` | `integration/scores-history` |
| BUG-12 | Fixed | One set of rating labels | `lib/skill-score-core.ts`, `lib/onboarding-options.ts` | `score-explain` |
| BUG-13 | Fixed | One avatar, titles with entity names, branded 404 and error pages. The audit's "BG" against "B" avatar could not be reproduced, so its cause is unconfirmed | `app/ui/Avatar.tsx`, `app/not-found.tsx`, `app/error.tsx` | `e2e/pages` (headings); avatar checked by eye |

## Gaps

| ID | Status | Result |
|---|---|---|
| E-01 Peer feedback | Done | 1–5 ratings and comments for 30 days after a hackathon; the dashboard lists who is waiting |
| E-02 Admin | Done | Skill requests, hackathons, members, comments, jobs and audit log under `/admin` |
| E-03 Demo data | Done | `npm run demo`: 40 or so synthetic people in a separate, labelled database |
| E-04 Developer pages | Done | `/developers/[id]` with an invite button |
| E-05 Profile editing | Done | `/profile/edit` |
| E-06 Account deletion | Done | Page and `DELETE /api/v1/me` |
| E-07 Priorities | Done | Must, important, nice (3, 2, 1) |
| E-08 Hackathon editing | Done | Create, edit, hide; the import doesn't overwrite an admin's edits |
| E-09 Availability | Done | Time zone and preferred hours, used in matching |
| E-10 API | Done | Profile, skills, requests, feedback, resumes, GitHub, account and admin endpoints |
| E-11 Email | Behind configuration | Queued, retried and sent through Resend once keys are set. Never sent live |
| E-12 Navigation | Done | Both pages are in the top bar |

## Features in section 4

All fourteen are implemented. These parts differ from the specification:

| Specification | What was built | Why |
|---|---|---|
| Services in `src/server/services` | They stay in `lib/` | The modules already were the service layer. Moving them would only add noise to the diff |
| Optional LLM pass on resumes | None | Catalog matching is reproducible and can cite page and snippet. An LLM could only propose catalog skills anyway |
| Exact team search for at most 40 candidates | The whole pool, for up to three seats | Dropping people who are beaten on every need keeps the result exact and fast enough |
| `/ready` fails on queue lag | Reports `degraded` and still answers 200 | A slow queue doesn't stop an instance serving pages, and taking them all out would make it worse |
| Postgres rate limiter | Redis, with memory as fallback | Redis support already existed |
| `zod-to-openapi` | A small generator of our own | zod 4 makes JSON Schema itself, and a test compares the result with the real routes |
| Test-only sign-in bypass | None. Tests create the session row Auth.js would | No code in the app to get wrong. `/demo` is separate and refuses to run in production |

## Found along the way

- **Any member could read the admin audit log.** `/admin/operations` relied on the admin layout
  for its check, but Next.js lets a client request a page without its layout. It was
  reproduced in a browser test that failed on the old build. Every page now checks for itself,
  and `tests/page-guards.test.ts` fails if a new one doesn't.
- **Next.js 16.3.3 had published critical advisories**, including remote code execution. The app
  is now on 16.5.2, with zod 4.
- **`npm run worker` ignored `.env`**, so following the README gave a worker that only logged errors. It now
  loads the file, and stops with a reason when the database URL is missing.
- `.env.example` pointed at port 6379, so SkillGrid could share another project's Redis. Redis is now opt-in.
- A suspended member with a live session was redirected in a loop; signed-out visits to
  member pages logged server crashes. Both fixed.

## Tests whose expectations changed

Tests changed where the specification changed the rule, not to hide a failure: peer ratings
(three levels became 1–5), the GitHub formula, discovery defaults, score explanations, the reason stored with
history, and actions that now answer a signed-out caller with a message instead of throwing.

## Database migration

Two new migrations. `20261217120000_time_zone_names_and_git_evidence` only corrects data: it renames old
time zones and removes the false "Git" entries, after logging them. The worker then recomputes those scores.

`20261216120000_evidence_pipeline` drops no table or column and deletes no
row. It adds `resumes`, `skill_evidence`, `github_connections` and `feedback_comments`, and fills them
from existing data. It rewrites only unsafe project links, after logging them.

Old peer ratings map to 2, 3 and 5. The old code can't write feedback to the
new schema, so **stop the old server before migrating**. A `pg_dump` backup is the way back.

## What was mocked or blocked

Everything here is built and waits only for keys. None of it has been used live.

| Integration | State | To enable it |
|---|---|---|
| Google sign-in | Not exercised; tests create sessions directly | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |
| GitHub | Full OAuth and sync run against a local stand-in, never github.com | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` |
| Email | Queueing tested, sending not | `RESEND_API_KEY`, `EMAIL_FROM` |
| Resume storage | Local disk tested, Vercel Blob not | `BLOB_READ_WRITE_TOKEN`, or `RESUME_STORAGE_DIR` |
| Scanned resumes | The "can't read this" path is tested, OCR is not | `OCR_SPACE_API_KEY` |
| Project analysis by LLM | The keyword fallback is tested | `OPENROUTER_API_KEY` |
| Scheduled jobs on a host | Routes tested with a secret | `CRON_SECRET` |
| Shared cache and rate limits | Memory fallback tested; needed for more than one instance | `REDIS_URL` |

## Known limitations

- Vitest 3 brings development-only advisories, one of them critical. They don't reach the production
  install; the fix is a move to Vitest 5.
- Leaving a page in the middle of an action can log a Next.js warning about `headers()` inside
  `after()`. No test found a user-visible effect.
- GitHub evidence covers only public repositories the person owns.
- Two friends can still rate each other highly. Two raters, one rating per team and the time window make it
  harder, not impossible.
- Without Redis, each instance counts rate limits on its own.

## Next steps

1. Sign in once with a real Google account, and connect a real GitHub OAuth app.
2. Build the Docker image on a machine with free disk space, then let CI run.
3. Upgrade to Vitest 5.

## Interview talking points

1. **Scores you can trace.** Every point links to a row in an append-only ledger: the page of the resume,
   the repository, or the rating. Corrections supersede rows, and a scoring version triggers a recompute.
   (`lib/evidence-ledger.ts`, `lib/skill-score-core.ts`)
2. **Peer feedback that resists gaming.** One rater gives at most 60% of the points and can't verify a skill.
   Only teammates can rate, only for 30 days, once per skill, and a unique index holds that under a double
   submit. (`lib/peer-feedback.ts`)
3. **Greedy against optimal.** Coverage is submodular, so plain greedy is within 63% of the best team. Ours
   also weighs availability and intent, which voids that guarantee, so the real optimum is computed
   and shown beside it. (`lib/team-formation-core.ts`)
4. **A job queue in Postgres.** Jobs commit with the change that caused them. Workers claim with
   `SKIP LOCKED`, retry with backoff, and dead-letter. A worker that dies loses its lock, and
   handlers are safe to run twice. (`lib/jobs/`)
5. **Concurrency the database enforces.** Two people accepting the last seat: the team row is locked, one gets
   in, the other is told it's full. Unique indexes catch any code path that forgets the lock.
   (`lib/teams.ts`, `tests/integration/team-lifecycle.test.ts`)
