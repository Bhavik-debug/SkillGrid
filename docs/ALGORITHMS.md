# Scoring and team formation

Both algorithms are deterministic, pure functions (`lib/skill-score-core.ts`,
`lib/team-formation-core.ts`) with exhaustive unit tests. Every number a user
sees can be traced back to its inputs.

## Evidence score (per skill, 0–100)

Each source contributes up to a fixed weight; levels are on a 0/2/3/4 scale
(none/beginner/intermediate/advanced):

| Source | Weight | Contribution |
|---|---|---|
| GitHub (bytes of code per language, repo topics) | 45 | `45 × level/4` |
| Peer ratings (lower median across teammates) | 25 | `25 × level/4` |
| Resume (skill found on the active resume) | 20 | `20` if present |
| Self-rating | 10 | `10 × level/4` |

`score = round(sum)`. The profile score is the mean of the top five skill scores,
zero-padded (so one strong skill can't masquerade as a strong profile).

**Verification status** is derived, never claimed:

- `verified` — GitHub or peer evidence exists (third-party)
- `supported` — on the active resume only (a document, but self-authored)
- `claimed` — self-rating only

An "advanced" self-rating alone scores **10/100** and stays `claimed`: unverified
claims cannot outrank verified work. The breakdown per skill and source is shown on
`/profile/grid` and returned by `GET /api/v1/me/score`; every change to the profile
score is appended to `score_history`.

Resume extraction records provenance for each skill: the line it was found on,
whether it was in a Skills list or used in prose (project/experience), and a
confidence (0.6 list-only, 0.8 prose, 0.9 both).

## Team formation

Inputs: the team's requirements (catalog skills with weight 1–3, default 2,
from "looking for" or an override), current members' skill scores, and a
candidate pool (one SQL query: onboarded users not already in a team for this
hackathon who hold ≥1 required skill, pre-ranked by summed matching score,
capped at 200).

**Coverage.** A requirement is covered by the strongest member's score,
saturating at 60 (a solid, evidenced skill):

    cov(r) = min(1, max_{m ∈ team} score(m, r) / 60)
    F(T)   = Σ_r w_r · cov_T(r) / Σ_r w_r          (weighted coverage, 0..1)

**Candidate score** against the current team:

    total = 100 · (0.60·gain + 0.15·evidence + 0.15·availability + 0.10·intent)

| Term | Meaning |
|---|---|
| `gain` | Marginal weighted coverage the candidate adds, `Σ w_r·max(0, cov_c(r) − cov_T(r)) / Σ w_r` |
| `evidence` | ½ · share of the candidate's matching score that is verified + ½ · profile score/100 |
| `availability` | Mean overlap with current members (weekdays vs weekends = 0; flexible/both = 1; unknown = ½) |
| `intent` | 1 if they marked themselves "looking for a team" in this hackathon |

Ties break on `userId`, so results are stable.

**Planning the open seats (greedy weighted max-coverage).** `F` is monotone
submodular (a per-requirement max over members, summed with non-negative
weights). Picking, at each step, the candidate with the highest marginal gain
and re-scoring the rest against the updated coverage is the classic greedy for
max-coverage, guaranteed within **(1 − 1/e) ≈ 63%** of the optimal team of the
same size. Planning stops early when no one adds coverage — adding a fourth
React expert to a team that needs a DBA is not a recommendation.

This is why ranking alone is not enough: independent ranking would return the
three strongest React developers; the greedy plan returns one React developer,
one database developer and one DevOps developer (`tests/team-formation-core.test.ts`).

**Explanations.** Each recommendation lists matched skills (score, verified or
not, coverage added), required skills it doesn't cover, plain-language reasons,
and the exact formula with its terms. Recommendations never mention a skill the
candidate doesn't have a stored score for.

**Complexity.** Ranking is O(P·R) for P candidates and R requirements; planning
is O(S·P·R) for S open seats (S ≤ team size). With P ≤ 200, R ≤ 10, S ≤ 5 this is
≤ 10⁴ operations; measured end-to-end latency including queries is ~35 ms p50 on
5,000 profiles (see README).

## Project requirement extraction

`lib/project-analysis.ts`: the LLM (OpenRouter, JSON mode, temperature 0.2,
30 s timeout) proposes skills; each is accepted only if it resolves to a catalog
entry by slug, name or alias. Confidence is 0.95 when the description names the
skill outright, decreasing for later inferred picks. Any failure (missing key,
timeout, 429/5xx, invalid JSON) falls back to the deterministic resume matcher
over the description — it only returns skills the text actually names. Roles
(Frontend, Backend, Database, DevOps / Cloud, Data / ML, Mobile, Design,
Security, Blockchain) are inferred from the resulting skills.
