# Architecture

SkillGrid is a **modular monolith**: one Next.js (App Router) application
serves the UI, server actions and a versioned REST API, and the same codebase
runs as a background **worker**. PostgreSQL is the system of record (including
the job queue); Redis is an optional shared cache and rate-limit store.

```mermaid
flowchart LR
  B[Browser] -->|pages + server actions| W[Next.js web]
  C[API clients] -->|/api/v1 JSON| W
  W -->|Prisma, transactions| P[(PostgreSQL)]
  W -->|cache, rate limits| R[(Redis, optional)]
  W -. after(): small drain .-> Q
  W -->|resume files| F[(Vercel Blob or shared disk)]
  K --> F
  K -->|public repositories| G[GitHub API]
  W -->|OAuth + PKCE| G
  K[Worker: npm run worker] -->|claim FOR UPDATE SKIP LOCKED| Q[jobs table]
  Q --- P
  K --> P
  K -->|email| E[Resend]
  W -->|LLM, optional| O[OpenRouter]
  V[Vercel Cron] -->|/api/cron/jobs| W
```

Why not microservices: every feature reads and writes the same small set of
tables (users, skills, teams, invites) and most actions need a single
transaction across them. Splitting would turn those transactions into
distributed sagas with no scaling benefit at this size. Module boundaries are
kept inside the codebase instead (below), so a module can be extracted later
if one ever needs to scale independently.

## Layers

| Layer | Where | Responsibility |
|---|---|---|
| Transport | `app/api/v1/**/route.ts`, `app/**/actions.ts` | Parse + validate input (zod), call one service, map the result. No business logic. |
| API plumbing | `lib/server/api.ts`, `http.ts` | Auth, CSRF origin check, rate limit, request id, response envelope, error mapping, structured logs. |
| Authentication | `lib/server/authz.ts`, `page.ts` | Session → DB user; role and suspension read from the database on every request. Each page calls `pageUser()` or `pageAdmin()` itself. |
| Authorization | `lib/policy.ts` | One table of rules, `can(actor, action, resource)`, used by actions, API and services. |
| Domain services | `lib/teams.ts`, `lib/team-formation.ts`, `lib/skill-score.ts`, `lib/notifications.ts`, `lib/discovery.ts`, ... | Transactions, locking, invariants, side effects (jobs, audit). |
| Pure domain logic | `lib/*-core.ts`, `lib/team-rules.ts` | Deterministic rules and algorithms with no I/O. Unit-tested exhaustively. |
| Infrastructure | `lib/jobs/*`, `lib/server/{kv,cache,rate-limit,logger}.ts`, `lib/prisma.ts` | Queue, cache, rate limiting, logging, DB client. |

The `*-core.ts` split is the main testability lever: the scoring formula, team
rules, the formation algorithm, feed parsing, and LLM reply validation are pure
functions, so the unit tests run in ~3 seconds without a database.

## Data model (key tables)

- `users` (+ `role`), `profiles` (availability, interests, `evidenceScore`)
- `skills` (catalog; `keys` GIN-indexed for alias lookup), `user_skills` (self-ratings),
  `skill_scores` (per-user per-skill 0–100 score + `verified` flag), `score_history`
- `evidence_records` (what each source currently says) and `skill_evidence` (the append-only
  ledger behind every point, see [ALGORITHMS](ALGORITHMS.md#provenance))
- `resumes` (file key, status, error, request id), `github_connections` (account, sync status, ETag)
- `hackathons`, `teams`, `team_members`, `team_invites`, `participations`, `peer_feedback`, `feedback_comments`
- `notifications`, `notification_preferences`, `jobs`, `audit_logs`

### Invariants enforced by the database

| Invariant | Mechanism |
|---|---|
| One team per user per hackathon | `UNIQUE (hackathonId, userId)` on `team_members` (hackathonId denormalised for this) |
| At most one lead per team | Partial unique index `team_members(teamId) WHERE role = 'LEAD'` |
| At most one open invite/request per (team, person) | Partial unique index `team_invites(teamId, userId) WHERE status = 'PENDING'` |
| At most one queued job per dedupe key | Partial unique index `jobs(dedupeKey) WHERE status = 'PENDING'` |
| Notification delivered once | `UNIQUE notifications.dedupeKey` |
| One rating per (rater, teammate, skill, team); one comment per pair | Unique indexes |
| One profile per GitHub account | `UNIQUE github_connections.githubId` |
| Project links are http(s), ratings are 1–5 | `CHECK` constraints |
| Scores in range, valid team sizes and windows, no self-feedback | `CHECK` constraints (added `NOT VALID` so historical imports can't fail the migration; enforced for all new writes) |

Prisma's schema language cannot express partial indexes or CHECKs, so they live
in hand-written SQL at the end of migration `20261213000000_platform_backend`.
CI verifies there is no drift between migrations and `schema.prisma`.

### Indexes from query patterns

| Query | Index |
|---|---|
| Discovery: users holding skill X with score ≥ n | `skill_scores (skillId, score)` |
| Discovery default listing | `profiles (onboardingCompletedAt, evidenceScore)` |
| Hackathon listing by status | `hackathons (visibility, startsAt)`, `(visibility, endsAt)` |
| Inbox page / unread badge | `notifications (userId, createdAt DESC, id)`, partial `(userId) WHERE readAt IS NULL` |
| Worker claim | partial `jobs (runAt) WHERE status = 'PENDING'` |
| Expiry sweep | `team_invites (status, expiresAt)` |
| Pending invites for a user in a hackathon | `team_invites (hackathonId, userId, status)` |

## Concurrency

- **Team membership changes** (accept, leave, invite, transfer lead, remove)
  take `SELECT … FOR UPDATE` on the team row first, so two accepts for the last
  seat serialise; the second sees the first's member and gets "team is full".
  The partial unique indexes make the same rules hold even for code paths that
  skip the lock.
- **Joining a team in the same hackathon from two invites at once**: the
  `(hackathonId, userId)` unique constraint lets only one insert win; the insert
  uses `ON CONFLICT DO NOTHING` so the loser gets a rule error instead of an
  aborted transaction.
- **Score recomputation** takes a transaction-scoped advisory lock
  (`pg_advisory_xact_lock(hashtext('score:'||userId))`) so concurrent recomputes
  for one user (from a request and a job) can't interleave delete/insert. This
  replaced a "retry once on unique violation" loop.
- **Job claims** use `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED)`:
  any number of workers drain the queue without double-processing or blocking.

All of the above have integration tests that race real transactions
(`tests/integration/team-lifecycle.test.ts`, `jobs.test.ts`, `scores-history.test.ts`).

## Background jobs

`lib/jobs` is a Postgres-backed queue. Why not BullMQ: jobs are caused by
database writes (an invite was sent, evidence changed). Enqueuing into the same
database **inside the same transaction** (a transactional outbox) means the state
change and its job commit or roll back together — no dual-write window where
Redis holds a job for a rolled-back change, or a committed change lost its job.
Volume is tens of jobs per user action, well inside what a SKIP LOCKED queue
handles, and it keeps the deployable footprint to one datastore.

| Feature | Implementation |
|---|---|
| Retries | Exponential backoff with equal jitter (5 s → 1 h cap), per-job `maxAttempts` |
| Dead letter | `status = DEAD` after the last attempt or a `PermanentJobError`; admins inspect/retry at `/admin/operations` or `POST /api/v1/admin/jobs/{id}/retry` |
| Idempotency | Handlers are idempotent; notifications dedupe on a unique key; recomputes are full recomputes |
| Duplicate prevention | `dedupeKey` coalesces pending work (e.g. one `score.recompute` per user however many edits) |
| Crash recovery | Locks older than 5 min are reaped back to `PENDING` (or `CANCELLED` if superseded) |
| Scheduling | `schedulePeriodic()` enqueues with a time-bucket dedupe key, so any number of callers produce one job per period |
| Runners | `npm run worker` (long-running, graceful SIGTERM), `/api/cron/jobs` (serverless), `after()` drain right after a request |

Job types: `notification.send`, `email.send`, `score.recompute`, `peer.rebuild`,
`resume.extract`, `github.sync`, `invites.expire` (15 min), `scores.policy` (15 min),
`hackathon.reminders` (hourly), `hackathon.sync`, `github.resync` and `jobs.prune` (daily).

**Resumes.** The upload checks size and magic bytes, stores the file under a generated name,
and commits the `resumes` row together with its job. The page polls until it is `DONE` or
`FAILED`. A file that isn't a readable resume fails at once with the reason; a storage error is
retried first. Every failure shows a reference that matches the request id in the logs.

**GitHub.** The OAuth callback only asks GitHub who the person is, then drops the token. The
sync reads public data with the app's own credentials, so it can repeat weekly without a stored
user token. It sends the last ETag, waits as long as GitHub's rate-limit headers ask, and
writes nothing if the person disconnects during the scan.

**Skill matching.** Web and email addresses are blanked out before matching, so a GitHub link is not
evidence of Git. "GitHub" still finds Git in the skill search, but never in a resume. A skill that only
follows from another one stores which one (`impliedBy`), and every screen and API response says so.

## Notifications

Domain transactions call `notify(tx, …)`, which validates the payload and
enqueues a `notification.send` job — nothing user-visible happens until commit.
The worker applies per-type preferences (in-app / email), inserts with
`skipDuplicates` on `dedupeKey`, and queues `email.send` for opted-in types.
Links are validated as app-relative paths, so a notification can never become an
open redirect.

Times in a notification are stored as ISO 8601 and formatted when shown (`lib/local-time.ts`):
in the reader's profile time zone, else the browser's. Emails and the API use the profile zone, else
Asia/Kolkata. Time zones are saved under their current IANA name; older names such as
`Asia/Calcutta` are accepted and translated (`lib/time-zones.ts`).

## Request ids

`proxy.ts` gives every response an `X-Request-Id`, apart from static files. A caller's own id is kept when it
is well formed. The page, API route or server action behind the request logs the same id, and it is the
reference shown in error messages.

## Caching

`lib/server/cache.ts` is a read-through cache with **namespace versioning**:
keys embed a per-namespace version counter, and invalidation increments it —
O(1), no key scans, identical in Redis and memory. Concurrent misses share one
load (single-flight). Only viewer-independent data is cached under shared keys:

| Namespace | Data | TTL | Invalidated by |
|---|---|---|---|
| `hackathons` | Published hackathon pages | 60 s | admin create/visibility/publish, feed sync |
| `catalog` | Skill catalog | 5 min | skill review decisions |
| `profile:<id>` | Public profile | 5 min | that user's score recompute |

Cache and rate-limit failures degrade (miss / allow) and are logged; Redis is never
required for correctness.

## Security

- **AuthN**: Auth.js database sessions (Google). **AuthZ**: role from DB per request;
  `ADMIN_EMAILS` only bootstraps (audited) and never demotes.
- **IDOR**: every service takes the actor id from the session; ownership/membership
  checked server-side (e.g. recommendations are members-only; `markRead` filters by
  owner so foreign ids are no-ops).
- **CSRF**: server actions have Next's built-in origin check; `/api/v1` unsafe methods
  require a matching `Origin` (or `Sec-Fetch-Site: same-origin`).
- **Pages**: a layout can't protect the pages inside it, because Next.js renders both at once and
  lets a client request a page segment alone. Every page checks for itself, and
  `tests/page-guards.test.ts` fails if a new one doesn't.
- **Browser**: Content-Security-Policy with a per-request script nonce (`proxy.ts`), no framing,
  `nosniff`, HSTS. Links people add are http(s) only and rendered `noopener noreferrer nofollow ugc`.
- **Suspension** deletes sessions, blocks sign-in and hides the person from search.
- **Input**: zod schemas on every API input (ids, slugs, sizes); JSON bodies capped at 64 KB;
  SQL only via Prisma or tagged-template `$queryRaw` (parameterised).
- **Uploads**: PDF detected by magic bytes (client MIME/extension not trusted), 5 MB cap,
  20 s extraction timeout, per-user upload rate limit, private storage under generated names; exports omit storage keys.
- **Rate limits**: per user (or IP) — reads 120/min, writes 30/min, AI 6/min, uploads 5/min.
- **Privacy**: public profiles exclude email, files, GitHub identity and evidence payloads;
  feedback never names the rater to the person rated. Admins can see who wrote a comment.
- **Account deletion** removes the person's data and files and hands over or deletes their teams. Ratings they gave
  stay, without a link to them, so teammates' scores don't change.
- **Secrets**: cron routes use constant-time bearer comparison; GitHub tokens are never persisted.
- **LLM**: user text is delimited and the model is told to ignore embedded instructions; every
  returned skill is validated against the catalog; failures fall back to deterministic matching.
