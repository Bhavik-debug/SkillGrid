# SkillGrid

**Evidence-backed developer discovery and hackathon team formation.**

Developers build a skill profile from evidence (GitHub code, resume, teammate
ratings, self-assessment), and every skill gets a transparent 0–100 score that
separates *verified* work from *claims*. Teams for hackathons are formed with
an explainable recommendation engine that optimises for skill coverage rather
than just picking the highest scorers.

Backend-focused: a modular-monolith Next.js app on PostgreSQL with a
transactional job queue, database-enforced invariants, a versioned REST API,
Redis caching and rate limiting, and a deterministic fallback for every AI
feature.

## Features

| Area | What it does |
|---|---|
| Skill profiles | Open skill catalog with aliases ("ReactJS" → React), self-ratings, admin-reviewed requests for new skills |
| Evidence scoring | Per-skill score from GitHub (45), peer ratings (25), resume (20), self (10); verified / supported / claimed status; per-source breakdown and score history |
| Resume intelligence | PDF text extraction (OCR fallback), catalog matching with provenance (source line, list vs. usage, confidence); user reviews before anything is self-rated |
| Discovery | Filter developers by skills (all must match), minimum proficiency, availability, interests, hackathon; ranked in SQL |
| Team formation | Ranked candidates with explanations + greedy weighted max-coverage plan for open seats; members-only |
| Hackathons | Feed import (Devfolio, Unstop, Devpost) with admin review, search, status filters, keyset pagination, reminders |
| Teams | Create, list, invite, request to join, accept/decline/cancel, invite expiry, lead hand-over, member removal, leave with automatic lead succession |
| Notifications | In-app inbox, unread badge, bulk mark-read, per-type in-app/email preferences, optional email (Resend) |
| Project analysis | Describe an idea → required skills and roles (LLM, validated against the catalog; keyword fallback) |
| Admin | Skill-request review, hackathon moderation, job queue health with dead-letter retry, audit log |
| Privacy | Public profiles omit email/files/evidence; JSON export of all personal data |

## Engineering highlights

- **Database-enforced invariants.** One team per user per hackathon, one lead per
  team, one open invite per (team, person), one queued job per dedupe key — via
  unique and partial unique indexes, plus CHECK constraints for ranges. Row locks
  (`SELECT … FOR UPDATE`) serialise membership changes; races are covered by
  integration tests that fire real concurrent transactions.
- **Transactional outbox job queue on Postgres.** Jobs are enqueued in the same
  transaction as the change that caused them, claimed with `FOR UPDATE SKIP LOCKED`,
  retried with exponential backoff + jitter, dead-lettered after `maxAttempts`,
  reaped when a worker dies, and coalesced by dedupe key.
  ([why not BullMQ](docs/ARCHITECTURE.md#background-jobs))
- **Explainable, deterministic algorithms.** Evidence scoring and a submodular
  team-coverage objective with a (1 − 1/e) greedy guarantee. ([details](docs/ALGORITHMS.md))
- **Query performance.** Discovery ranking moved from "load all matches, sort in JS"
  into a single indexed SQL aggregate: **374 ms → 11.5 ms p50** at 5,000 profiles.
- **API layer.** `/api/v1` with zod validation, a consistent envelope, request ids,
  CSRF origin checks, per-user rate limits, DB-backed RBAC and an OpenAPI 3.1 document.
- **Graceful degradation.** Redis down → cache misses and allowed requests; LLM down →
  keyword extraction; email unconfigured → in-app only; job failures never touch committed data.

## Tech stack

Next.js 16 (App Router, server actions, route handlers) · TypeScript · PostgreSQL 16 ·
Prisma 6 · Auth.js v5 (Google, database sessions) · Redis 7 (ioredis) · zod ·
Vitest · Docker / Docker Compose · GitHub Actions. Optional: OpenRouter (LLM),
Resend (email), Vercel Blob (resume storage), OCR.space.

## Quick start (Docker)

```bash
cp .env.example .env
# set AUTH_SECRET (openssl rand -base64 32) and GOOGLE_CLIENT_ID/SECRET
docker compose up --build
```

This starts PostgreSQL, Redis, a one-shot migrate + catalog seed, the web app on
<http://localhost:3000>, and the job worker. If ports 3000/5432/6379 are taken on your
machine, set `APP_HOST_PORT`, `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT`. To make yourself an admin, put your
Google email in `ADMIN_EMAILS` before signing in.

Optional demo data (300 developers, 12 hackathons, teams):

```bash
docker compose run --rm worker npx tsx scripts/seed-demo.ts 300 12
```

## Local development

Requirements: Node 20+, PostgreSQL 14+, optionally Redis.

```bash
npm install                      # also runs prisma generate
cp .env.example .env             # point DATABASE_URL at your database
npm run db:deploy                # apply migrations
npm run db:seed                  # skill catalog (idempotent)
npm run dev                      # web app on :3000
npm run worker                   # job worker, in a second terminal
```

Without a separate worker, jobs still run: a small batch is drained right after
each request that queued work (`after()`), and `/api/cron/jobs` drains on a schedule.

Creating a new migration after editing `prisma/schema.prisma`:

```bash
npx prisma migrate dev --name describe_change
```

Partial indexes and CHECK constraints are hand-written SQL appended to a migration
(Prisma can't express them); CI fails on any drift between migrations and the schema.

## Testing

```bash
npm run typecheck                # next typegen + tsc
npm run lint
npm test                         # unit tests: pure logic, no database
npm run test:integration         # needs DATABASE_URL to a database whose name contains "test"
```

Integration tests run against real PostgreSQL (they truncate tables, so they refuse
to run unless the database name contains `test`):

```bash
docker run -d --name sg-test-pg -e POSTGRES_PASSWORD=pw -e POSTGRES_DB=skillgrid_test -p 55432:5432 postgres:16-alpine
export DATABASE_URL=postgresql://postgres:pw@localhost:55432/skillgrid_test
npx prisma migrate deploy && npx prisma db seed
npm run test:integration
```

What they cover: concurrent invites/accepts/joins, DB constraint enforcement, invite
expiry and sweeps, lead transfer and removal, job queue semantics (SKIP LOCKED,
backoff, dead-letter, reaping, dedupe, periodic scheduling), the notification outbox
(atomicity, idempotency, preferences, IDOR), advisory-locked score recomputes and
history, recommendations (ranking, exclusions, access control), and the HTTP API
end-to-end (401/403/422/409/429, CSRF, pagination, RBAC bootstrap).

### Performance

```bash
export DATABASE_URL=postgresql://…/skillgrid_bench
npx prisma migrate deploy && npx prisma db seed
npx tsx scripts/seed-demo.ts 5000 20
npx tsx scripts/bench.ts 30
```

Measured locally (PostgreSQL 16 in Docker on a Windows laptop, 5,000 profiles,
27,454 skill scores, 8,267 teams; 30 runs after warm-up). Numbers are
environment-specific; rerun on your hardware.

| Operation | p50 | p95 |
|---|---|---|
| Discovery, no filter | 10.6 ms | 11.4 ms |
| Discovery, 1 skill (SQL ranking) | 11.5 ms | 14.2 ms |
| Discovery, 1 skill, *previous implementation* | 374.2 ms | 432.5 ms |
| Discovery, 2 skills + min score | 14.4 ms | 19.3 ms |
| Discovery, page 5 | 13.6 ms | 18.0 ms |
| Open teams (seat check in SQL) | 23.8 ms | 26.9 ms |
| Team recommendations (pool ≤ 200 + greedy plan) | 34.9 ms | 42.0 ms |
| Hackathon list, cache cold | 6.0 ms | 6.9 ms |
| Hackathon list, cache warm | 0.2 ms | 0.3 ms |

## Deployment

**Containers (any VM / Kubernetes / Fly / Render):** build the `Dockerfile`; run
`npx prisma migrate deploy` once per release, then the image with `npm start` (web)
and `npm run worker` (one or more workers). Set `JOBS_INLINE_DRAIN=off` on web
instances when workers run. Health check: `GET /api/v1/health`.

**Vercel:** set the environment variables from `.env.example`, run
`npx prisma migrate deploy` against production before deploying, and keep the crons
in `vercel.json` (`/api/cron/jobs`, `/api/cron/hackathons`, authenticated with
`CRON_SECRET`). Vercel's Hobby plan runs crons at most daily; for prompt background
work either rely on the post-request drain, use a paid plan for frequent crons, or run
the worker container elsewhere.

After deploying the `platform_backend` migration, run
`npx tsx prisma/scripts/backfill-scores.ts` once so existing users get the new
`verified` flag and score history immediately (otherwise it fills in on their next change).

## Configuration

See [`.env.example`](.env.example). Only `DATABASE_URL`, `AUTH_SECRET`, `AUTH_URL`
and Google OAuth credentials are required. Everything else is optional and degrades
gracefully:

| Variable | Without it |
|---|---|
| `REDIS_URL` | Per-instance memory cache and rate limits |
| `OPENROUTER_API_KEY` | Project analysis uses keyword matching |
| `RESEND_API_KEY`, `EMAIL_FROM` | No email; in-app notifications only |
| `BLOB_READ_WRITE_TOKEN` | Resume upload fails with a clear message |
| `OCR_SPACE_API_KEY` | Scanned (image-only) PDFs can't be read |
| `GITHUB_CLIENT_ID/SECRET` | GitHub evidence unavailable |
| `CRON_SECRET` | Cron routes refuse all requests |

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — modules, data model, invariants, concurrency, jobs, caching, security
- [Algorithms](docs/ALGORITHMS.md) — evidence scoring, team formation, project analysis
- [API](docs/API.md) — conventions and endpoints; contract at `/api/v1/openapi.json`

## Known limitations

- Sign-in is Google-only (by design for a campus deployment; Auth.js supports adding providers).
- Semantic (embedding) search is not implemented: the catalog-normalised skill graph plus
  SQL ranking covers discovery well at this scale, and the LLM path handles free-text ideas.
- Account deletion is not self-service yet (team leadership hand-off on deletion needs a
  defined policy); data export is available.
- Resume parsing runs in the request (with a timeout) so users can review results
  immediately; very large scanned PDFs depend on the OCR provider's limits.

## Origin and credits

SkillGrid began as a university software-engineering course project by Yash
Vishnoi and Saksham Boran (see the git history; original repository:
`yvishi/UCS503P-202627-SkillGrid-Project`). This repository builds on that work:
the evidence grid, skill catalog, onboarding, feed import and team rules come
from it; the platform backend (job queue, notifications, RBAC, REST API, team
formation engine, caching, invariants and the work described above) was added
on top. Released under the MIT License — see [LICENSE](LICENSE).



