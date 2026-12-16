# SkillGrid — Claude Code Master Prompt

You are working in the SkillGrid repository as a principal backend engineer. Your job is to take SkillGrid from "strong backend skeleton with an unfinished core" to a complete, secure, tested, demonstrable product that its author can defend in Backend Engineer, SDE and Forward Deployed Engineer interviews.

Work autonomously. Do not stop after producing a plan. Do not ask for approval for ordinary engineering decisions. Make the changes, run the app, run the tests, debug failures, and keep going until every acceptance criterion below passes or is explicitly reported as blocked by missing credentials.

---

## 0. Ground rules

1. **Inspect before changing.** Read the whole repository first: `package.json`, the Next.js `app/` tree (pages, layouts, server actions, route handlers under `app/api`), `prisma/schema.prisma` and every migration, auth configuration (Auth.js / NextAuth, Google provider, domain restriction), the job queue and worker, the scoring code, the recommendation code, the resume and GitHub integrations, the Devfolio import cron, the OpenAPI document, existing tests, lint and TS config, env files (`.env.example`), README. Browser findings below are from a live audit; the code is the source of truth. Where the code shows a better solution than the one suggested here, use it and explain why in your final report.
2. **Preserve what works.** Do not rewrite working modules. Keep the existing UI design language, the `/api/v1` surface (add to it; don't break it), the error envelope `{ error: { code, message, requestId } }`, the rate limiting headers, the job queue with dead letters, the audit log, data export, notification preferences, the scoring weights (unless versioned per §4.4), and the greedy recommender (extend it).
3. **Safety.**
   - Never run destructive database commands against a database you did not create for tests (`prisma migrate reset`, `db push --force-reset`, `DROP`, `TRUNCATE` on the dev DB). Use a separate test database (e.g. `DATABASE_URL_TEST` / a `skillgrid_test` schema) for automated tests.
   - Write additive, reversible Prisma migrations. Data fixes go in migrations or idempotent scripts.
   - No destructive Git operations (`reset --hard`, force push, history rewrites). Commit in logical steps on a new branch `feat/audit-remediation` if the repo is a Git repo. Do **not** push or deploy.
   - Never commit secrets. Document every new env var in `.env.example` and the README.
   - If a step needs credentials you don't have (Google OAuth, GitHub OAuth, LLM API key, email provider, cron secret), implement it fully behind configuration, add a mocked path for tests and local dev, and list it as BLOCKED in the final report. Do not fake success.
4. **Do not weaken tests to make them pass.** Fix the code. If a test is wrong, explain why before changing it.
5. **AI stays lightweight.** LLMs may assist resume extraction and project-to-skill analysis only, always with a deterministic fallback that produces useful output on its own. Scoring, permissions, eligibility, team optimisation and moderation are deterministic and explainable.

---

## 1. What the app is

SkillGrid is an evidence-backed developer discovery and hackathon team formation platform for students (currently restricted to Thapar Google accounts). Every skill gets a transparent 0–100 score built from four sources, keeping verified work separate from claims:

| Source | Max points | Verified? |
| --- | --- | --- |
| GitHub (repo languages/topics) | 45 | Yes |
| Peer ratings from teammates | 25 | Yes |
| Resume | 20 | No (evidence, not verification) |
| Self-rating (Just starting / Comfortable / Confident → 5 / 7.5 / 10) | 10 | No |

Profile score = average of the user's top five skill scores. Teams form per hackathon (one team per user per hackathon). A greedy recommender fills open seats to maximise weighted skill coverage, where coverage per requirement is currently ≈ `min(bestScore / 60, 1)`.

Stack observed: Next.js 16.3.3 (App Router, Turbopack, server actions), React 19, Auth.js with Google (cookie `authjs.session-token`), PostgreSQL + Prisma, a DB-backed job queue, in-memory cache/rate limiter, OpenAPI 3.1 at `/api/v1/openapi.json`.

---

## 2. Current state from the live audit (16 Dec 2026)

### 2.1 Route inventory

UI: `/` (landing + Google sign-in), `/onboarding` (resume path 7 steps, manual path 6 steps: Skills, Interests, Availability, Projects, GitHub, Review), `/dashboard`, `/dashboard/teammates` (Find teammates), `/dashboard/teams` (Find a team), `/hackathons`, `/hackathons/[slug]`, `/teams`, `/invites`, `/notifications` (nav label "Inbox"), `/profile`, `/profile/grid`, `/profile/skills`, `/profile/resume`. Not present: `/admin`, `/settings`, any page for another developer's profile.

API `/api/v1`: `GET /health`, `GET /skills`, `GET /hackathons`, `GET /hackathons/{slug}`, `GET /developers`, `GET /developers/{id}`, `GET /me/score`, `GET /me/export`, `GET|POST /teams`, `GET /teams/{id}/recommendations`, `POST /teams/{id}/leave`, `PUT /teams/{id}/lead`, `DELETE /teams/{id}/members/{userId}`, `POST /teams/{id}/invites`, `POST /teams/{id}/join-requests`, `GET /invites`, `POST /invites/{id}/{action}`, `GET /notifications`, `POST /notifications/read`, `GET /notifications/unread-count`, `GET|PUT /notifications/preferences`, `POST /projects/analyze`, `GET /admin/audit-logs`, `GET /admin/jobs`, `POST /admin/jobs/{id}/retry`. Other handlers: `/api/auth/*`, `/api/github/start`, `/api/github/callback`, `/api/cron/hackathons`.

### 2.2 Verified working — preserve and cover with tests

- Signed-out users redirect to `/`; API returns 401. Users without completed onboarding redirect to `/onboarding`; API returns 403 "Finish setting up your profile first." Completed users visiting `/onboarding` go to `/dashboard`.
- Resume upload validation: client rejects non-PDF and >5 MB; server rejects a renamed text file by content ("Resume must be a PDF file."); a valid non-resume PDF is rejected with "no resume-style sections found".
- Skill picker: search, alias matching (`reactjs`→React, `JS`→JavaScript, `c++`→cpp), Enter adds top match, duplicates shown as ADDED, unknown skill can be reported with comfort level and note, shows PENDING REVIEW, request can be cancelled. Ratings autosave.
- Interests and availability steps enforce a selection. Profile submit lands on `/dashboard` with a 5-step guide.
- `/me/score` per-source breakdown and history; `/profile/grid` explanation matches the API.
- Discovery query validation returns 422 for bad page, minScore, interest, availability and >N skills. Idea analysis falls back honestly when AI is unavailable.
- Hackathon list/search and states; unknown slug → 404.
- Team creation: trims and validates name (2–60), drops unknown skills, enforces one team per hackathon (409), **5 parallel creates → exactly one 201 and four 409**. Unlist/list works. Lead can't hand lead to self or remove self (409). Last member leaving deletes the team.
- Invites: self-invite → 409; inviting a user without completed profile → 403.
- Recommendations return requirements, ranked candidates, plan with before/after coverage, gaps.
- "I'm looking for a team" toggles both ways.
- Notification preferences save and round-trip through the API; UI honestly says email isn't configured.
- API rejects non-JSON bodies and malformed JSON (400). Rate limiting: ~93 requests then 429 with `retry-after` and `x-ratelimit-*` headers.
- Public developer profile hides email. 375 px layout has no horizontal overflow.

### 2.3 Bugs to fix (each needs a regression test)

| ID | Severity | Defect | Reproduction | Required fix |
| --- | --- | --- | --- | --- |
| BUG-01 | Critical | Resume upload fails for a valid resume PDF | Onboarding → "I have a resume" → upload a 1-page text PDF with Summary/Experience/Education/Skills/Projects → Continue. Also on `/profile/resume` → "Upload and read skills". Result: "Something went wrong uploading your resume. Please try again." Server action returns `{status:"error"}`; no request id. Classification works (non-resume PDFs are rejected correctly), so failure is in a later stage (storage, LLM extraction, DB write). | Reproduce locally with server logs, find root cause, fix. Then rebuild per §4.1 (job-based, deterministic fallback). Never show a generic error without a request id and a next step. |
| BUG-02 | High (security) | Project links accept `javascript:` and other unsafe schemes | Onboarding → Projects → `javascript:alert(1)` → submit. Stored; `/profile` renders it as `<a target=_blank>` (React 19 neutralised the href, but the raw value is in the RSC payload and in `/me/export`). | One shared Zod URL schema: `http`/`https` only, max length, trimmed, normalised. Use it in server actions and API. Migration/script that nulls or removes existing unsafe links (and logs what it removed). Render user links through a `SafeExternalLink` helper (`rel="noopener noreferrer nofollow ugc"`). |
| BUG-03 | Medium | Project link validated only at final submit; no per-row remove | `hello world` passes the Projects step, fails only at Review. | Validate inline on the step (same schema). Add remove buttons per row. |
| BUG-04 | High | GitHub connect fails before reaching GitHub with misleading copy | `/api/github/start?returnTo=/onboarding` redirects straight to `/onboarding?github=error`; UI says "approve access on GitHub's screen when it opens". | Detect missing/invalid config at startup and in the route; show "GitHub isn't configured on this server" (like email). Distinguish error reasons (`not_configured`, `denied`, `state_mismatch`, `exchange_failed`) and show matching copy. Validate `returnTo` as a same-origin relative path. See §4.2. |
| BUG-05 | Medium | Hydration mismatch on `/onboarding` after GitHub redirect | Server renders `<nav aria-label="Profile setup progress">`, client renders motion `<div style={{opacity:1,transform:none}}>` inside `OnboardingWizard` → `Stepper`. | Make the initial step and wrapper identical on server and client (derive step from searchParams on the server and pass it down; render the motion wrapper consistently or disable initial animation). Zero hydration errors in the console on every route. |
| BUG-06 | Low | Old server error stays visible beside a new client error on the resume step | Upload fake PDF (server error), then choose a 6 MB file. | Clear server error state when the file changes. |
| BUG-07 | Low | `GET /api/v1/skills` `meta.total` is always 323 (catalog size) | `?q=zzzz` → 0 items, total 323. | Return the match count, or rename to `catalogSize`. Update OpenAPI. |
| BUG-08 | Low | Wrong status codes | Invite unknown `userId` → 403 (should be 404). `POST /invites/{id}/hack` → 404 (should be 422 per spec). | Fix and align OpenAPI. |
| BUG-09 | Low | Interest labels mis-cased in discovery filters ("Web dev", "Devops", "Design (ui/ux)", "Embedded/iot") | Compare `/dashboard/teammates` vs onboarding. | One label map used everywhere. |
| BUG-10 | Low | Team "looking for" silently drops valid skills past 5 | Enter 7 skills incl. one unknown: Figma (valid, 7th) dropped without notice. | Replace the comma text box with the skill autocomplete (max 5 chips, disabled at limit). Server still enforces max 5 and returns which entries were rejected. |
| BUG-11 | Low | Score history adds a row on every rating click | Toggle Redis Comfortable→Confident→Comfortable: +2 rows. | Write history only when the score actually changes, with a `reason`; coalesce changes within a short window (e.g. 10 min) per user. |
| BUG-12 | Low | Three vocabularies for one rating: "Confident" / "strong" / "advanced" | Editor vs grid vs `/me/score`. | One enum with one display label set. |
| BUG-13 | Low | Shell polish | Avatar "BG" on dashboard vs "B" elsewhere; generic titles ("SkillGrid – Hackathon"); default unstyled 404. | Shared avatar component; `generateMetadata` with entity names; branded `not-found.tsx` and `error.tsx`. |

### 2.4 Missing or incomplete functionality

| ID | Severity | Gap |
| --- | --- | --- |
| E-01 | Critical | Peer feedback not built ("coming soon"), though scoring reserves 25 points, dashboard step 5 promises it, a notification type exists and export has `peerFeedbackGiven`. |
| E-02 | Critical | No admin interface: skill requests stay "pending review" forever; no hackathon moderation; admin API covers only audit logs and jobs. |
| E-03 | High | No seed/demo data: discovery, Find a team, invites, recommendations only show empty states. |
| E-04 | High | No UI for another developer's profile (API `GET /developers/{id}` exists). |
| E-05 | High | Projects, interests, availability and bio not editable after onboarding (`bio` exists in the model). |
| E-06 | High | No account deletion (export exists). |
| E-07 | Medium | Team requirement weights fixed at 2; lead can't prioritise. |
| E-08 | Medium | Hackathons can't be created/edited; only Devfolio cron import. |
| E-09 | Medium | Availability is 4 coarse buckets; no time zone or hours. |
| E-10 | Medium | No REST endpoints for profile, skills, feedback, skill requests. |
| E-11 | Low | Email delivery not configured (disclosed in UI). |
| E-12 | Medium | Find teammates / Find a team not in the top nav. |

### 2.5 Architecture weaknesses observed (confirm in code)

- Server actions and `/api/v1` handlers appear to duplicate validation and logic (project URL validation differed between step and submit). Server-action errors carry no `requestId`.
- Cache and rate limiter are in-memory (`/health` reports `cache: "memory"`).
- Mixed pagination: cursor (hackathons) vs page numbers (developers).
- Recommender coverage counts self-reported scores; all weights fixed.
- Hypotheses to check: profile interests/availability/projectLinks/skillRatings stored as JSON/array columns (indexing for discovery); hand-written OpenAPI drifting from validators; job worker runtime, locking and idempotency; resume pipeline calling an LLM synchronously without fallback; authorization checks scattered per route.

---

## 3. Target architecture

Keep one Next.js application and one PostgreSQL database. Do not introduce microservices, Kafka, a separate Python service, a vector database, GraphQL or Kubernetes.

1. **Domain services layer** (e.g. `src/server/services/*`): `profile`, `skills`, `evidence`, `scoring`, `resume`, `github`, `feedback`, `teams`, `invites`, `recommendations`, `notifications`, `hackathons`, `admin`. Server actions and `/api/v1` route handlers both call these; neither contains business rules.
2. **Validation**: Zod schemas in one place (`src/server/schemas`), shared by actions, handlers and the OpenAPI generator (e.g. `zod-to-openapi`). OpenAPI is generated, not hand-maintained; add a test that fails if the generated spec changes without being committed.
3. **Authorization**: one policy module (`can(user, action, resource)`) covering roles (`USER`, `ADMIN`), team membership, team lead, onboarding completion, feedback eligibility. Every action and handler calls it. Add an authorization test matrix.
4. **Errors and tracing**: a request id generated per request/action (reuse the existing mechanism), propagated to logs, job payloads and every error response, including server-action results (`{ ok:false, code, message, requestId }`). Structured JSON logs (pino or equivalent) with `requestId`, `userId`, route, duration, outcome.
5. **Transactions and concurrency**: every multi-row write in a transaction. Enforce invariants in the database: unique `(userId, hackathonId)` membership, unique pending invite per `(teamId, userId)`, unique feedback per `(raterId, rateeId, skillId, teamId)`, seat limits checked with row locks (`SELECT … FOR UPDATE` on the team) when accepting invites/requests. Keep the existing concurrency-safe team creation.
6. **Background jobs**: keep the DB-backed queue. Confirm/implement `FOR UPDATE SKIP LOCKED` claiming, exponential backoff, max attempts → dead letter, idempotency keys, and a documented worker runtime for dev (`npm run worker`) and production. Job types: `resume.extract`, `github.sync`, `score.recompute`, `invites.expire`, `hackathons.import`, `notifications.email`, `hackathon.reminder`.
7. **Rate limiting/cache**: put the limiter behind an interface. Memory adapter for dev/tests; a Postgres-backed adapter (or Redis only if the deployment target is multi-instance and Redis is available). Document the choice.
8. **Pagination**: cursor (keyset) pagination everywhere in `/api/v1`, including `/developers`. Keep accepting `page` for one release if the UI depends on it, or migrate the UI.
9. **Indexes**: add indexes for discovery (`UserSkill(skillId, score)`, `TeamMember(hackathonId)`, `Notification(userId, readAt, createdAt)`, `Evidence(userId, skillId)`, etc.). Check query plans for the discovery and recommendation queries with seeded data.

---

## 4. Features to build

### 4.1 Resume pipeline (Essential — fixes BUG-01)

- Upload: validate type by magic bytes and size ≤ 5 MB (keep current checks), store the file (local disk adapter in dev, object storage adapter configurable), create `Resume` row with status `PENDING`, enqueue `resume.extract`, return immediately. UI polls status (or uses a lightweight refresh) and shows `Processing → Done (N skills found) / Failed (reason, requestId, retry)`.
- Extraction: PDF text extraction (OCR path only if already present and configured), section detection, then **deterministic skill matching** against catalog names and aliases with word-boundary rules and an implication table (e.g. FastAPI ⇒ Python, Next.js ⇒ React/JavaScript, Django ⇒ Python). Optional LLM pass may add context (years, project names) and propose skills, but only catalog-matched skills become evidence, and the pipeline succeeds without an LLM key.
- Each matched skill becomes an `Evidence` row (§4.3) with the resume id, page, and a short snippet where it was found.
- Multiple resumes: one active; switching active resume recomputes scores. Keep the existing UI on `/profile/resume`.
- Tests: fixture PDFs (valid resume, non-resume, scanned/empty text, encrypted, huge), unit tests for matching, integration test for the job.

### 4.2 GitHub evidence (Essential — fixes BUG-04)

- OAuth with `state` (signed, short-lived) and PKCE if supported; `returnTo` restricted to same-origin relative paths. Read-only scopes.
- Detect missing `GITHUB_CLIENT_ID/SECRET`: the Connect button shows "GitHub isn't configured on this server" and the route returns a typed error.
- `github.sync` job: list the user's own non-fork repos, languages (bytes) and topics, pushed dates. Map languages/topics to catalog skills. Points scale with share of bytes, number of repos and recency (decay), capped at 45. Store each contributing repo as Evidence with repo name, bytes, last push. Re-sync on demand and on a schedule; handle rate limits (ETag/`If-None-Match`, backoff). Disconnect deletes GitHub evidence and recomputes.
- Tests with a mocked GitHub client (no network).

### 4.3 Evidence provenance ledger (High value)

- `Evidence` table: `id, userId, skillId, source (SELF|RESUME|GITHUB|PEER), sourceRef (resumeId/repo/feedbackId), detail (snippet / bytes / rating), weight, extractorVersion, confidence, createdAt, supersededAt`. Append-only; corrections supersede.
- `/me/score` and the grid explanation link each contribution to its evidence rows. The public profile shows verified sources and counts, not private snippets.
- Audit log entries for evidence changes made by admins.

### 4.4 Scoring v2 — versioned and explainable (High value)

- Keep weights (45/25/20/10) and the "verified only via GitHub or peers" rule. Add `scoringVersion` to every stored score; a `score.recompute` job recomputes all users when the version changes.
- Score history row only when a skill or profile score actually changes, with `reason` (`resume_uploaded`, `github_synced`, `peer_feedback`, `self_rating_changed`, `policy_changed`) and coalescing (BUG-11).
- Single source of truth for rating labels (BUG-12).
- Unit tests for every formula branch, including caps, rounding and the top-five average.

### 4.5 Peer feedback (Essential — E-01)

- Eligibility: rater and ratee were members of the same team for a hackathon that has ended (or the team was active ≥ N days, configurable). No self-feedback. Window: e.g. 30 days after hackathon end.
- Content: 1–5 rating for each of the ratee's skills the rater chooses (at least one), optional short comment (moderated length, plain text).
- Uniqueness: one feedback per `(raterId, rateeId, skillId, teamId)`; editable within the window.
- Scoring: peer points use the mean rating with diminishing returns per additional rater; full 25 points require ≥ 2 distinct raters; a single rater counts at most a fraction (e.g. 60%). A skill becomes "verified" by peers only at ≥ 2 raters.
- Visibility: ratee sees aggregated scores and comments without rater identity by default; admins can see identities for abuse handling.
- Notifications: "Peer feedback received"; dashboard step 5 becomes live with a list of teammates awaiting feedback.
- API: `GET /feedback/pending`, `POST /feedback`, `GET /me/feedback` (received, aggregated). Tests for eligibility, duplicates, permissions and score impact.

### 4.6 Admin console (Essential — E-02, E-08)

- `/admin` gated by `ADMIN` role (seeded admin; bootstrap via `ADMIN_EMAILS` env).
- Skill requests: list, approve (create skill with category and aliases), add as alias of an existing skill, merge duplicates, reject with reason. Approving converts the requester's pending skill into a real rated skill. Notify via "Skill requests reviewed".
- Hackathons: create, edit (dates, team size min/max, location, URL), hide/unhide, see imported source; validation `startsAt < endsAt`, `1 ≤ min ≤ max`. Import cron is idempotent (upsert by source + external id).
- Users: view, change role, suspend (blocks sign-in and hides from discovery).
- Jobs and audit logs pages over the existing APIs; retry dead jobs.
- Every admin action writes an audit log entry.

### 4.7 Team formation and recommendations (High value — E-07)

- Requirements: lead edits required skills with autocomplete chips (max 5, BUG-10) and a priority per skill (Must / Important / Nice → weights 3/2/1).
- Coverage: by default only verified evidence plus resume counts fully; self-only scores count at a discount (e.g. 50%), toggleable. Keep `min(score/target,1)` with target configurable.
- Candidate filters: onboarded, not already in a team for this hackathon, looking-for-team users boosted, availability overlap factor.
- Algorithm: keep greedy as default; for small problems (≤ 3 open seats and ≤ 40 candidates after pruning to top-K per skill) also compute the exact optimum and show "greedy vs optimal" coverage. Each pick shows its marginal gain per requirement; candidates not picked show a one-line "why not" (lower marginal gain, availability mismatch, already covered).
- Team skill-gap matrix on the team page (members × required skills), gaps linking to Find teammates prefilled.
- Invites and join requests: on accept, lock the team row and check seat limit and one-team-per-hackathon in the same transaction; auto-cancel the user's other pending requests for that hackathon; expire invites via job at 7 days or hackathon end.
- Tests: unit tests on synthetic pools (greedy correctness, optimal ≥ greedy, tie-breaking determinism), concurrency test (two accepts for the last seat → one succeeds).

### 4.8 Discovery (High value — E-04, E-12)

- Skill autocomplete chips (reuse onboarding picker) instead of slug text boxes; unknown skills can't be entered.
- Sort: score for selected skills, verified count, recently active. Keyset pagination. Filter state in URL on every list page, including hackathon search.
- Public developer profile page `/developers/[id]`: verified vs claimed skills, evidence counts, interests, availability, project links (safe), invite button when the viewer leads a team with an open seat.
- Add "Find teammates" and "Find a team" to the top navigation.
- Interest labels from one map (BUG-09).

### 4.9 Profile and account (High value — E-05, E-06, E-09)

- Edit projects (add, remove, validate inline — BUG-02/03), bio, interests, availability. Availability gains time zone and optional preferred hours.
- Account deletion: confirm, revoke sessions, delete personal data, remove from teams (transfer lead or delete team), anonymise feedback given (keep aggregate scores of others intact), write audit log. Export stays.

### 4.10 Notifications

- Generate notifications for every type already defined (invite, join request, accepted, declined, expired, member joined/left/removed, lead change, hackathon reminder, peer feedback, skill request reviewed) inside the same transaction as the event (outbox pattern), deliver email via job only if configured.
- Unread count, mark read (bulk), unread filter — keep current UI.

### 4.11 API completion (High value — E-10)

Add: `GET|PATCH /me/profile`, `GET|PUT|DELETE /me/skills/{slug}`, `POST /me/skill-requests`, `GET /feedback/pending`, `POST /feedback`, `GET /me/feedback`, `DELETE /me` (account deletion), admin endpoints for skill requests, hackathons and users. Cursor pagination everywhere. Generated OpenAPI. Fix BUG-07 and BUG-08.

### 4.12 UX fixes

- Every failure shows a specific message, a next step and the request id (BUG-01, BUG-04).
- Clear stale errors (BUG-06). Inline validation for project links (BUG-03).
- Consistent rating vocabulary (BUG-12) and interest labels (BUG-09).
- Avatar, page titles, 404 and error pages (BUG-13).
- Replace hard-coded "Thapar" copy with config (`ORG_NAME`, `ALLOWED_EMAIL_DOMAINS`).
- Zero hydration errors (BUG-05). Keep the existing accessible patterns (labelled radio groups, text labels on grid cells, labelled progress nav).

### 4.13 Observability

- Structured logs across actions, API and jobs with `requestId`.
- `/api/v1/health` (liveness) and `/api/v1/ready` (DB, queue lag thresholds, config checks: GitHub/LLM/email configured flags without secrets).
- Admin jobs page shows queue depth, oldest pending age, dead letters.

### 4.14 Seed data (Essential — E-03)

`npm run db:seed` (idempotent): an admin; ~40 developers with mixed evidence (self only, resume, GitHub mock data, peer feedback), varied interests and availability; several hackathons (past, running, upcoming); teams at different fill levels; pending invites and join requests; a finished hackathon with feedback so some skills are verified; pending skill requests. Seed must work without any external credentials.

### Optional (only if time remains; explain the decision)

- Postgres/Redis rate-limiter adapter for multi-instance deploys.
- Configurable organisations via allowed email domains (no multi-tenant schema).
- Skill implication table improvements before considering embeddings.

### Do not build

Microservices, Kafka/brokers, a separate Python service, a vector database, GraphQL, Kubernetes.

---

## 5. Testing requirements

Set up (or extend) and run:

1. **Unit tests** (Vitest or the repo's runner): scoring formulas and caps, rating labels, URL schema, resume skill matcher, GitHub language mapping, peer aggregation, recommender (greedy, exact, tie-breaks, discounts), authorization policy.
2. **Integration tests** against a real test PostgreSQL database (migrated fresh per run): every `/api/v1` endpoint's happy path and error codes; transactions and constraints; concurrency (parallel team creates, two accepts for the last seat, duplicate feedback); job processing with retries and dead letters; the authorization matrix (user A cannot read/modify user B's teams, invites, feedback, export; non-admins get 403 on admin routes).
3. **End-to-end tests** (Playwright) with seeded users and two browser contexts: onboarding manual path; resume path with a fixture PDF; adding/reporting skills; creating a team; inviting; second user accepting; recommendations shown; after hackathon end, both submit peer feedback; scores and notifications update; admin approves a skill request. Use a test auth bypass that only exists when `NODE_ENV=test` (never in production builds) or a mocked OAuth provider.
4. **Security tests**: `javascript:`/`data:` URL rejection, open-redirect protection on `returnTo`, CSRF posture of JSON API (non-JSON rejected), rate limiting, upload validation (magic bytes, size), no email exposure in public endpoints.
5. **Checks**: `prisma migrate deploy` on an empty DB, `prisma migrate diff` shows no drift, `tsc --noEmit`, lint, production `next build`, and a smoke run of the built app (`next start`) hitting `/api/v1/health`.

Run everything, fix failures, rerun until green. Report coverage for the services layer.

---

## 6. Production readiness

- README: what SkillGrid is, architecture diagram (Mermaid), scoring model and recommender explanation, local setup (Node version, Postgres via Docker Compose, `.env` from `.env.example`, migrate, seed, run app and worker), tests, deployment guide, known limitations.
- `.env.example` listing every variable with comments: database URLs, auth secret, Google OAuth, allowed domains, org name, GitHub OAuth, LLM key (optional), email provider (optional), storage, cron secret, admin emails, rate-limit backend.
- `docker-compose.yml` for Postgres (and nothing else unless justified).
- Startup config validation that fails fast on required vars and logs which optional integrations are disabled.
- Security headers (CSP allowing only needed origins, `X-Content-Type-Options`, `Referrer-Policy`, frame-ancestors).
- CI workflow file (GitHub Actions) running lint, typecheck, unit, integration (with a Postgres service), build. Do not push.

---

## 7. Execution order

1. Inspect the repo and run the existing checks; record the baseline.
2. Build the seed script and test database setup.
3. Fix BUG-01..BUG-13 with regression tests; shared schemas, service layer, request ids.
4. Resume pipeline, GitHub evidence, provenance, scoring v2.
5. Peer feedback and admin console.
6. Recommender upgrades, invites hardening, discovery, profile editing and deletion, API completion.
7. Observability, docs, CI, security headers.
8. Full test run, production build, manual smoke of every route in the browser with seeded users.

Commit after each step with a clear message.

---

## 8. Final report (write to `AUDIT_REMEDIATION.md` and summarise in chat)

- Every BUG and E item: status (fixed / partial / blocked), files changed, test that covers it.
- Every R/feature in §4: implemented or not, with reasons for any deviation and any better solution you chose.
- Test results (counts per suite), build result, migration list.
- Integrations BLOCKED by missing credentials and exactly which env vars unlock them.
- Known limitations and suggested next steps.
- Five interview talking points grounded in the actual implementation (scoring with provenance, peer feedback anti-gaming, coverage optimisation greedy vs optimal, job queue reliability, database-enforced concurrency).

---

## 9. Acceptance criteria

- A fresh clone runs with: install → start Postgres → migrate → seed → app + worker, with no external credentials.
- With seed data, every page has meaningful content; Find teammates and Find a team are in the nav.
- A valid resume PDF produces resume evidence without an LLM key; failures show a reason and request id.
- GitHub evidence works with real credentials and with the mocked client in tests; missing config is reported honestly.
- A skill can become "verified" through peer feedback; feedback rules are enforced by the database and services.
- Admins can approve, alias, merge or reject skill requests and manage hackathons; actions are audited.
- Recommendations use priorities, discount self-claims, explain every pick, and show greedy vs optimal on small pools.
- Unsafe URLs cannot be stored; existing ones are cleaned.
- No hydration errors; no console errors on any route.
- Lint, typecheck, unit, integration, E2E and production build all pass.



# FINAL ADDITIONAL REQUIREMENTS — NO SHORTCUTS

These requirements override any conflicting implementation shortcuts.

## 1. Protect existing data and migrations
- Inspect the actual database connection before running migrations or scripts.
- Never reset, truncate or delete my existing development database.
- Never assume the database is disposable.
- Use a separate test database for automated tests.
- Make migrations additive and reversible wherever practical.
- Back up or provide a safe recovery strategy before risky data transformations.
- Do not modify existing environment secrets.

## 2. Separate demo data from real users
- All seeded developers, hackathons, teams, invitations and evidence must be clearly marked as synthetic demo data.
- Never fabricate evidence for real users.
- Never show mock GitHub verification as real GitHub verification.
- Demo data must not be created automatically in production.
- Provide a clear, reproducible demo setup with multiple test accounts and documented login instructions.
- Ensure the demo environment cannot accidentally contaminate production data.

## 3. No fake or superficial implementations
- Every visible button must perform its advertised action.
- Every form must persist valid data correctly.
- Every important workflow must have a real backend implementation.
- No placeholder success messages.
- No hardcoded recommendation results.
- No fabricated scores or verification labels.
- No unfinished "coming soon" features among the essential product requirements.
- If an integration requires unavailable credentials, implement its proper configuration handling, testable mock and honest user-facing failure state.

## 4. Validate the entire product, not just individual modules
Test the application with at least two normal users and one admin test account.

Verify complete end-to-end workflows:
- Onboarding and profile creation.
- Resume ingestion and evidence creation.
- GitHub evidence synchronisation using a mocked client and live credentials if available.
- Skill-score calculation and explanation.
- Developer discovery.
- Team creation.
- Invitations and acceptance.
- Team recommendations.
- Peer feedback.
- Score recalculation.
- Admin skill-request approval.
- Notifications.
- Profile editing and account deletion.

Verify permissions between users. User A must not be able to access or modify User B's private resources.

## 5. Final production-quality verification
- Run all tests after the final code changes.
- Run the production build after the final code changes.
- Fix all reproducible critical and high-severity issues.
- Check for TypeScript errors, lint failures, hydration errors and broken routes.
- Verify that the README instructions actually work.
- Do not report a test as passing unless it was executed.
- Clearly separate verified results, mocked results and blocked live integrations.

## 6. Final acceptance rule
Do not declare SkillGrid complete merely because the implementation is finished.

Declare it complete only when the essential product workflows are implemented, tested and reproducible.

If anything remains incomplete, explain exactly what is missing, why it remains incomplete and what is needed to finish it.

The goal is a real, demonstrable software product, not a large codebase that merely looks impressive.