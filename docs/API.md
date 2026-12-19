# REST API (v1)

The machine-readable contract is served at **`GET /api/v1/openapi.json`**
(OpenAPI 3.1; a unit test fails if a route under `app/api/v1` is undocumented).

## Conventions

- **Auth**: the Auth.js session cookie (sign in through the web app). Roles come from the database.
- **CSRF**: `POST/PUT/PATCH/DELETE` must be same-origin (`Origin` header) or come from a non-browser client.
- **Envelope**: success `{ "data": …, "meta"?: … }`; failure
  `{ "error": { "code", "message", "details"?, "requestId" } }`. Every response has `X-Request-Id`; send your own to trace a call.
- **Errors**: 400 malformed · 401 not signed in · 403 forbidden / cross-site · 404 · 409 rule conflict
  (duplicate invite, full team, ended hackathon) · 422 validation (`details` lists fields) · 429 rate limited (`Retry-After`).
- **Pagination**: keyset cursors (`meta.nextCursor`, pass back as `?cursor=`) on every long list.
  `/developers` still accepts `?page=` for older clients.
- **Rate limits**: `X-RateLimit-Limit/Remaining/Reset` headers.

## Endpoints

Everything needs a session except `/health`, `/ready` and `/openapi.json`. `/admin/*` needs the
admin role. Most of the rest also needs a finished profile (403 otherwise).

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness, with database, cache and queue state |
| GET | `/ready` | Readiness: can this instance serve requests, and which integrations are on |
| GET | `/me/export` | Download all of the caller's data |
| GET | `/skills` | Search the skill catalog. meta.total counts the matches |
| GET | `/hackathons` | List published hackathons (cached 60s) |
| GET | `/hackathons/{slug}` | A hackathon with the caller's team |
| GET | `/developers` | Discover developers, ranked and keyset-paginated |
| GET | `/developers/{id}` | A developer's public profile: skills with verification and evidence counts, never email or files |
| DELETE | `/me` | Delete the caller's account and personal data for good |
| GET | `/me/profile` | The caller's editable profile |
| PATCH | `/me/profile` | Change some profile fields. Missing keys stay as they are, null clears |
| GET | `/me/skills` | The caller's self-rated skills |
| GET | `/me/skills/{slug}` | One of the caller's skills |
| PUT | `/me/skills/{slug}` | Add a skill or change its rating |
| DELETE | `/me/skills/{slug}` | Remove a skill |
| GET | `/me/skill-requests` | The caller's requests for missing skills: pending, or rejected with a reason |
| POST | `/me/skill-requests` | Ask for a missing skill (201), or add it when the catalog already has it (200) |
| GET | `/me/score` | The caller's score per skill and source, with the evidence behind it and history |
| GET | `/me/feedback` | Ratings and comments about the caller, averaged and unsigned |
| GET | `/me/resumes` | The caller's resumes and how reading each one went |
| POST | `/me/resumes` | Upload a PDF resume. It is read in the background; poll the GET for its status |
| GET | `/me/resumes/{id}` | One resume |
| DELETE | `/me/resumes/{id}` | Delete a resume, its file and its evidence |
| GET | `/me/github` | The connected GitHub account and its last sync, or null |
| POST | `/me/github` | Sync GitHub evidence now |
| DELETE | `/me/github` | Disconnect GitHub and remove its evidence |
| GET | `/teams` | The caller's teams |
| POST | `/teams` | Create a team (the caller becomes lead). Needs that can't be used come back in `rejected` |
| GET | `/teams/{id}/recommendations` | Ranked, explained candidates, a greedy plan for the open seats and, for up to 3 seats, the best possible coverage (members only) |
| POST | `/teams/{id}/leave` | Leave a team |
| PUT | `/teams/{id}/lead` | Hand the lead role to a member (lead only) |
| DELETE | `/teams/{id}/members/{userId}` | Remove a member (lead only) |
| POST | `/teams/{id}/invites` | Invite someone (lead only); expires in 7 days or at hackathon end |
| POST | `/teams/{id}/join-requests` | Ask to join a listed team |
| GET | `/invites` | Invites to the caller, requests to their teams, and what they sent |
| POST | `/invites/{id}/{action}` | Accept, decline or cancel an invite or join request |
| POST | `/feedback` | Rate a teammate from an ended hackathon; sending it again replaces the ratings |
| GET | `/feedback/pending` | Ended hackathons whose teammates the caller can still rate |
| GET | `/notifications` | The caller's notifications, newest first |
| POST | `/notifications/read` | Mark notifications read (bulk) |
| GET | `/notifications/unread-count` | Unread count |
| GET | `/notifications/preferences` | Per-type notification preferences |
| PUT | `/notifications/preferences` | Update notification preferences |
| POST | `/projects/analyze` | Skills and roles a project description needs (LLM with a keyword fallback) |
| GET | `/admin/audit-logs` | Audit log |
| GET | `/admin/jobs` | Job queue stats and recent jobs by status |
| POST | `/admin/jobs/{id}/retry` | Retry a dead-lettered job |
| GET | `/admin/skill-requests` | Pending skill requests, grouped |
| POST | `/admin/skill-requests/{key}` | Approve, merge or reject a group of skill requests |
| GET | `/admin/hackathons` | Hackathons of every visibility |
| POST | `/admin/hackathons` | Create a hackathon |
| PUT | `/admin/hackathons/{id}` | Replace a hackathon's details |
| PATCH | `/admin/hackathons/{id}` | Publish or hide a hackathon |
| GET | `/admin/users` | Find users |
| PATCH | `/admin/users/{id}` | Change a role, suspend or reinstate a user |

Cron (bearer `CRON_SECRET`): `GET /api/cron/jobs` (schedule periodic jobs + drain),
`GET /api/cron/hackathons` (feed import).

## Example

```bash
# From a signed-in browser session (cookie), e.g. in devtools:
fetch("/api/v1/teams/<teamId>/recommendations?skills=react:3,postgresql:2,docker").then(r => r.json())
```

```jsonc
// shape of a real response; values illustrative
{
  "data": {
    "requirements": [{ "slug": "react", "name": "React", "weight": 3 }, …],
    "ranked": [{
      "userId": "…", "name": "Meera Iyer", "score": 78,
      "breakdown": { "gain": 0.83, "evidence": 0.71, "availability": 1, "intent": 1 },
      "matched": [{ "slug": "postgresql", "name": "PostgreSQL", "score": 72, "verified": true, "adds": 1 }],
      "missing": [{ "slug": "docker", "name": "Docker" }],
      "reasons": ["Fills gaps in PostgreSQL (72).", "Verified by GitHub or peer feedback: PostgreSQL.", "Actively looking for a team in this hackathon."],
      "pending": false
    }],
    "plan": { "picks": […], "coverageBefore": 33, "coverageAfter": 100, "gaps": [] }
  }
}
```
