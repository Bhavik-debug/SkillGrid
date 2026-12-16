# REST API (v1)

The machine-readable contract is served at **`GET /api/v1/openapi.json`**
(OpenAPI 3.1; a unit test fails if a route under `app/api/v1` is undocumented).

## Conventions

- **Auth**: the Auth.js session cookie (sign in through the web app). Roles come from the database.
- **CSRF**: `POST/PUT/PATCH/DELETE` must be same-origin (`Origin` header) or come from a non-browser client.
- **Envelope**: success `{ "data": …, "meta"?: … }`; failure
  `{ "error": { "code", "message", "details"?, "requestId" } }`. Every response has `X-Request-Id`.
- **Errors**: 400 malformed · 401 not signed in · 403 forbidden / cross-site · 404 · 409 rule conflict
  (duplicate invite, full team, ended hackathon) · 422 validation (`details` lists fields) · 429 rate limited (`Retry-After`).
- **Pagination**: keyset cursors (`meta.nextCursor`, pass back as `?cursor=`) for hackathons,
  notifications and audit logs; `?page=` for ranked discovery.
- **Rate limits**: `X-RateLimit-Limit/Remaining/Reset` headers.

## Endpoints

| Method | Path | Access | Purpose |
|---|---|---|---|
| GET | `/health` | public | DB, cache and queue health |
| GET | `/skills?q=&category=` | user | Catalog search (aliases resolve: "ReactJS" → React) |
| GET | `/hackathons?q=&status=&source=&cursor=` | user | Published hackathons (cached 60 s) |
| GET | `/hackathons/{slug}` | member | Hackathon + caller's team and participation |
| GET | `/developers?skill=&minScore=&availability=&interest=&hackathon=&page=` | member | Discovery, ranked by summed score |
| GET | `/developers/{id}` | member | Public profile (no email/files/evidence payloads) |
| GET | `/me/score` | user | Per-skill score breakdown by source + history |
| GET | `/me/export` | user | Download all personal data (JSON) |
| GET / POST | `/teams` | member | My teams / create a team |
| GET | `/teams/{id}/recommendations?skills=react:3,postgresql` | team member | Ranked, explained candidates + greedy plan |
| POST | `/teams/{id}/invites` | lead | Invite `{userId}` (expires in 7 days or at hackathon end) |
| POST | `/teams/{id}/join-requests` | member | Ask to join a listed team |
| POST | `/teams/{id}/leave` | team member | Leave (lead passes to the earliest member) |
| PUT | `/teams/{id}/lead` | lead | Hand over lead `{userId}` |
| DELETE | `/teams/{id}/members/{userId}` | lead | Remove a member |
| GET | `/invites` | member | To me / to my teams / sent |
| POST | `/invites/{id}/accept\|decline\|cancel` | invitee or lead / sender | Respond or withdraw |
| GET | `/notifications?unread=&cursor=` | user | Inbox |
| POST | `/notifications/read` | user | `{ids:[…]}` or `{all:true}` |
| GET | `/notifications/unread-count` | user | Badge count |
| GET / PUT | `/notifications/preferences` | user | Per-type in-app / email |
| POST | `/projects/analyze` | member | `{description}` → skills, roles, method (`llm` or `keyword`) |
| GET | `/admin/audit-logs` | admin | Filterable audit trail |
| GET | `/admin/jobs?status=` | admin | Queue stats + jobs |
| POST | `/admin/jobs/{id}/retry` | admin | Requeue a dead-lettered job |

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
