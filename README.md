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
| Evidence scoring | Per-skill score from GitHub (45), peer ratings (25), resume (20), self (10); every point links to the evidence row behind it; score history with reasons |
| Resumes | PDF read by a background job (OCR optional), catalog matching with page and snippet, links and email addresses ignored, several resumes with one active, retry on failure |
| GitHub | Proves account ownership with OAuth + PKCE, then a background job reads public, non-fork repositories. No token is stored |
| Peer feedback | Teammates rate each other 1–5 for 30 days after a hackathon. Anonymous to the person rated; two raters are needed to verify a skill |
| Discovery | Filter developers by skills (all must match), minimum score, availability, interests, hackathon; ranked in SQL, keyset pages |
| Team formation | Prioritised needs (must / important / nice), ranked candidates with reasons, a greedy plan and, for up to 3 seats, the exact optimum next to it |
| Hackathons | Feed import (Devfolio, Unstop, Devpost), admin create / edit / hide, search, status filters, reminders in each person's time zone |
| Teams | Create, list, invite, request to join, accept / decline / cancel, invite expiry, lead hand-over, member removal |
| Notifications | In-app inbox, unread badge, per-type in-app / email preferences, optional email (Resend) |
| Admin | Skill requests (approve, merge, reject with a reason), hackathons, members (roles, suspension), feedback comments, job queue, audit log |
| Privacy | Public profiles omit email, files and evidence snippets; JSON export and self-service account deletion |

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
  team-coverage objective, with the greedy plan checked against an exact search. ([details](docs/ALGORITHMS.md))
- **Query performance.** Discovery ranking moved from "load all matches, sort in JS"
  into a single indexed SQL aggregate: **180 ms → 11 ms p50** at 2,000 profiles.
- **API layer.** `/api/v1` with zod validation, a consistent envelope, request ids,
  CSRF origin checks, per-user rate limits, one policy table for permissions and an OpenAPI 3.1
  document generated from the same schemas that validate requests.
- **Graceful degradation.** Redis down → cache misses and allowed requests; LLM down →
  keyword extraction; email unconfigured → in-app only; job failures never touch committed data.

## Tech stack

Next.js 16 (App Router, server actions, route handlers) · TypeScript · PostgreSQL 16 ·
Prisma 6 · Auth.js v5 (Google, database sessions) · Redis 7 (ioredis) · zod 4 ·
Vitest · Playwright · Docker / Docker Compose · GitHub Actions. Optional: OpenRouter (LLM),
Resend (email), Vercel Blob (resume storage), OCR.space.

## Try it without any accounts

Needs Node 24 (22.9 or later should work) and Docker.

```bash
npm install
cp .env.example .env             # then set AUTH_SECRET (openssl rand -base64 32)
docker compose up -d postgres
npm run demo                     # http://localhost:3001/demo
```

If port 5432 is taken, add `POSTGRES_HOST_PORT=5433` to `.env` and use the same port in
`DATABASE_URL`.

`npm run demo` creates its own database (`skillgrid_demo`), fills it with a made-up
campus and switches every external integration off. Pick an account on `/demo`:

| Account | Shows |
|---|---|
| Asha Verma | Leads a team with open seats: recommendations, a join request, feedback to give |
| Kabir Anand | Has an invitation to accept and a skill request in review |
| Meera Nair | Evidence from every source, with verified skills |
| Nova Newcomer | Starts at onboarding |
| Demo Admin | `/admin`: skill requests, hackathons, members, feedback, job queue |

`npm run demo -- --reset` starts the data over. Demo people and hackathons are flagged in
the database and labelled on screen, and so is their GitHub evidence. The demo sign-in
does not exist in production builds, and the server refuses to start there if
`DEMO_LOGIN` is set.

## Local development

```bash
npm install                      # also runs prisma generate
cp .env.example .env             # set AUTH_SECRET; DATABASE_URL matches docker compose
docker compose up -d postgres    # Redis is optional, see REDIS_URL in .env
npm run db:deploy                # apply migrations
npm run db:seed:catalog          # skill catalog only (safe to repeat, fine for production)
npm run dev                      # web app on :3000
npm run worker                   # background jobs, in a second terminal
```

Signing in needs Google OAuth credentials (redirect URI
`http://localhost:3000/api/auth/callback/google`). To look around without them, use
`npm run demo` above, or put the demo campus in this database:

```bash
npm run db:seed                  # catalog plus demo campus; run it again to start the demo over
npm run db:seed -- --with-real-users   # the same, in a database that has real accounts
npm run db:seed:remove           # deletes the demo rows and nothing else
```

Then set `DEMO_LOGIN=true` in `.env`, restart `npm run dev` and open `/demo`. The seeder only
writes to a database on this machine, and needs `--with-real-users` when real people are in it,
because demo people then show up in their search results and recommendations. Running it twice
gives the same rows as running it once.

To become an admin, put your Google email in `ADMIN_EMAILS` before signing in.

Without a separate worker, jobs still run: a small batch is drained right after
each request that queued work (`after()`), and `/api/cron/jobs` drains on a schedule.

After pulling changes, run `npm run db:deploy`, then restart the dev server and the worker.
Back up a database you care about first:

```bash
docker compose exec postgres pg_dump -U skillgrid -Fc skillgrid > skillgrid.dump
```

New migration after editing `prisma/schema.prisma`: `npx prisma migrate dev --name describe_change`.
Partial indexes and CHECK constraints are hand-written SQL appended to a migration
(Prisma can't express them); CI fails on any drift between migrations and the schema.

## Full stack in Docker

```bash
cp .env.example .env             # AUTH_SECRET and GOOGLE_CLIENT_ID/SECRET
docker compose up --build
```

Starts PostgreSQL, Redis, a one-shot migrate + catalog seed, the web app on
<http://localhost:3000>, and the job worker. Resumes are kept in a volume both share.
If ports are taken, set `APP_HOST_PORT`, `POSTGRES_HOST_PORT` or `REDIS_HOST_PORT`.

## Testing

```bash
npm run typecheck                # next typegen + tsc
npm run lint
npm test                         # unit tests: pure logic, no database
npm run test:integration         # needs DATABASE_URL to a database whose name contains "test"
npm run test:e2e                 # browser tests against a production build
```

**Integration tests** empty their tables, so they refuse to run unless the database
name contains `test`:

```bash
docker compose exec postgres createdb -U skillgrid skillgrid_test
export DATABASE_URL=postgresql://skillgrid:skillgrid@localhost:5432/skillgrid_test
npx prisma migrate deploy && npm run db:seed:catalog
npm run test:integration
```

They cover every `/api/v1` endpoint (signed out, wrong role, cross-site, bad input),
one member trying to read or change another's data through the API and through server actions,
races between real transactions (last seat, double invite, double feedback), who is notified
about what, the job queue, the resume pipeline on generated PDFs, GitHub sync against a fake
client, the demo seed, and account deletion.

**Browser tests** run Chromium against `next build && next start` on port 3200, with their
own database (`skillgrid_e2e`, created when missing, emptied on every run). First time:
`npx playwright install chromium`. Three members and an admin go from onboarding to a
resume, GitHub, a team, an invitation, feedback and an approved skill request. Other specs use
the admin console, end invitations and memberships in every possible way, reload each onboarding
step to catch hydration errors, and check request ids and the security policy. Every page is
checked at phone and laptop width for overflow, script errors and WCAG A/AA rules (axe), then
opened again as a member and an admin of the demo campus.
Google sign-in is not exercised: the tests create the session row Auth.js would. GitHub is a
local stand-in.

### Performance

```bash
export DATABASE_URL=postgresql://…/skillgrid_bench
npx prisma migrate deploy && npm run db:seed:catalog
npm run bench:seed -- 2000 30
npm run bench
```

Measured locally (PostgreSQL 16 in Docker on a Windows laptop, 2,000 profiles,
10,939 skill scores, 4,959 teams; 30 runs after warm-up). Rerun on your hardware.

| Operation | p50 | p95 |
|---|---|---|
| Discovery, no filter | 9.8 ms | 12.1 ms |
| Discovery, 1 skill (SQL ranking) | 11.0 ms | 13.6 ms |
| Discovery, 1 skill, *load all and sort in JS* | 179.5 ms | 192.5 ms |
| Discovery, 2 skills + min score | 9.7 ms | 11.1 ms |
| Open teams (seat check in SQL) | 17.3 ms | 23.1 ms |
| Team recommendations (greedy plan + exact search) | 21.4 ms | 26.9 ms |
| Hackathon list, cache cold / warm | 4.7 / 0.1 ms | 5.4 / 0.2 ms |

## Deployment

**Containers (any VM / Kubernetes / Fly / Render):** build the `Dockerfile`; run
`npx prisma migrate deploy` once per release, then the image with `npm start` (web)
and `npm run worker` (one or more workers). Set `JOBS_INLINE_DRAIN=off` on web
instances when workers run. `GET /api/v1/ready` says whether an instance can serve (the image's
health check); `GET /api/v1/health` is liveness. Set `BLOB_READ_WRITE_TOKEN`, or put
`RESUME_STORAGE_DIR` on a disk that the web app and workers share.

**Vercel:** set the environment variables from `.env.example`, run
`npx prisma migrate deploy` against production before deploying, and keep the crons
in `vercel.json` (`/api/cron/jobs`, `/api/cron/hackathons`, authenticated with
`CRON_SECRET`). Vercel's Hobby plan runs crons at most daily; for prompt background
work either rely on the post-request drain, use a paid plan for frequent crons, or run
the worker container elsewhere.

When the scoring rules change (`SCORING_VERSION`), the `scores.policy` job recomputes
everyone who is behind, so no manual backfill is needed.

## Configuration

See [`.env.example`](.env.example), which explains every variable. `DATABASE_URL` and
`AUTH_SECRET` are required: the server won't start without them. `AUTH_URL` and the Google
credentials are needed for real sign-in. `ORG_NAME`, `ORG_SHORT_NAME` and
`ALLOWED_EMAIL_DOMAINS` make the app yours. The rest is optional, and the app logs at
startup what is switched off:

| Variable | Without it |
|---|---|
| `REDIS_URL` | Per-instance memory cache and rate limits |
| `OPENROUTER_API_KEY` | Project analysis uses keyword matching |
| `RESEND_API_KEY`, `EMAIL_FROM` | No email; in-app notifications only |
| `BLOB_READ_WRITE_TOKEN` | Resumes go to `RESUME_STORAGE_DIR` (`.data/resumes` in development). Production with neither refuses uploads and says so |
| `OCR_SPACE_API_KEY` | Scanned (image-only) PDFs can't be read; the upload page says so |
| `GITHUB_CLIENT_ID/SECRET` | "GitHub isn't configured on this server" instead of a Connect button |
| `CRON_SECRET` | Cron routes refuse all requests |

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — modules, data model, invariants, concurrency, jobs, caching, security
- [Algorithms](docs/ALGORITHMS.md) — evidence scoring, team formation, project analysis
- [API](docs/API.md) — conventions and endpoints; contract at `/api/v1/openapi.json`

## Known limitations

- Sign-in is Google-only (Auth.js supports adding providers).
- GitHub evidence covers public repositories the person owns. Private work, organisation
  repositories and contributions to other people's projects don't count.
- Scores measure evidence, not ability. GitHub language bytes can be inflated by
  generated code, and two friends can still rate each other highly.
- On a small team, people may guess who wrote an unsigned comment.
- Without Redis, each instance keeps its own rate limits. Use Redis when running more than one.
- Search is catalog-based. There are no embeddings.

## Origin and credits

SkillGrid began as a university software-engineering course project by Yash
Vishnoi and Saksham Boran (see the git history; original repository:
`yvishi/UCS503P-202627-SkillGrid-Project`). This repository builds on that work:
the evidence grid, skill catalog, onboarding, feed import and team rules come
from it; the platform backend (job queue, notifications, RBAC, REST API, team
formation engine, caching, invariants and the work described above) was added
on top. Released under the MIT License — see [LICENSE](LICENSE).



