# Scoring and team formation

The algorithms are deterministic, pure functions (`lib/skill-score-core.ts`,
`lib/github-skills.ts`, `lib/team-formation-core.ts`) with unit tests. Every number a user
sees can be traced back to its inputs. No LLM takes part in scoring or ranking.

## Evidence score (per skill, 0–100)

Each source earns a share (0..1) of a fixed number of points:

| Source | Points | Share earned |
|---|---|---|
| GitHub | 45 | see below |
| Peer ratings | 25 | `mean rating / 5`, times 0.6 while there is only one rater |
| Resume | 20 | 1 when the skill is named, 0.5 when another skill only implies it (FastAPI ⇒ Python). The grid, public profile and API name the other skill |
| Self-rating | 10 | 0.5 just starting · 0.75 comfortable · 1 confident |

Only the final sum is rounded. The profile score is the mean of the top five skill scores,
zero-padded, so one strong skill can't pass for a strong profile.

**GitHub share.** 0.3 for appearing at all, up to 0.42 for the skill's share of all code (a
square root, full at 40% of the bytes), and up to 0.28 for the number of repositories (full
at 4). The total is multiplied by recency: 1 for work pushed in the last 6 months, falling
to 0.5 at 3 years. A topic with no matching code stops at 0.6, because it is only a label.
Forks don't count, and a language needs 1% of some repository or two repositories.

**Peer share.** One enthusiastic friend can give at most 60% of the peer points. The second
rater lifts that ceiling to 100%; later raters only move the mean.

**Status** is derived, never claimed:

- `verified`: GitHub evidence, or ratings from at least two teammates
- `supported`: on the active resume, or rated by one teammate
- `claimed`: a self-rating and nothing else

A "confident" self-rating alone scores **10/100** and stays `claimed`.

### Provenance

`skill_evidence` is an append-only ledger with one row per contribution: which resume page
and snippet, which repository, bytes and last push, or which rating, plus the extractor's
version. A correction never edits a row. It sets `supersededAt` and adds a new one. The grid
page and `GET /api/v1/me/score` list the rows behind each number. Other members see counts and
sources, not snippets.

### Versions and history

Every stored score carries `scoringVersion`. Raising `SCORING_VERSION` makes the
`scores.policy` job recompute everyone who is behind, in batches. `score_history` gets a row
only when the profile score changes, with the reason; changes for the same reason
within ten minutes update the last row, so clicking through ratings doesn't fill the history.

Version 2 (current) replaced three coarse levels with the shares above and raised peer
verification from one teammate to two.

## Team formation

Inputs: up to five catalog skills with a priority (must 3, important 2, nice to have 1),
the members' scores, and a candidate pool from one SQL query: onboarded, not suspended, not
already in a team for this hackathon, holding at least one needed skill, capped at 200.

**Coverage.** A need is covered by the strongest member's value, which saturates at a target
(60 by default, `COVERAGE_TARGET`):

    cov(r) = min(1, max_{m ∈ team} value(m, r) / 60)
    F(T)   = Σ_r w_r · cov_T(r) / Σ_r w_r          (weighted coverage, 0..1)

`value` is the score, **halved when only the person's own rating is behind it**. The viewer can
switch that discount off.

**Candidate score** against the current team:

    total = 100 · (0.60·gain + 0.15·evidence + 0.15·availability + 0.10·intent)

| Term | Meaning |
|---|---|
| `gain` | Weighted coverage the candidate adds |
| `evidence` | ½ · share of the matching score that is verified + ½ · profile score/100 |
| `availability` | Overlap of free days with the members, and of preferred hours (converted from each time zone to UTC) when both gave them |
| `intent` | 1 if they said they're looking for a team in this hackathon |

Ties break on `userId`, so results are stable.

**Filling the seats: greedy.** At each step, take the candidate with the highest total against
the coverage so far, then re-score the rest. It stops when nobody adds coverage: a fourth
React expert is no recommendation for a team that needs a database person.

`F` is monotone and submodular, so a greedy that looks at coverage alone is within
(1 − 1/e) ≈ 63% of the best team. Ours also weighs evidence, availability and intent, so that
bound is a guide here and not a guarantee. This is why we also compute the real optimum.

**Filling the seats: exact.** For up to three seats, `optimalTeam()` searches every
combination and returns the best possible coverage. Someone can be dropped from the search
when at least as many others as there are seats match or beat them on *every* need: any team
with them has an equal or better team without them. That keeps the answer exact, with no cap on
the pool. On 2,000 random candidates the search stays under two seconds (a unit test checks
it); with the real pool of at most 200, the whole request took 27 ms at p95. The tests compare it with brute force on
random pools and check that it is never worse than greedy.

The page shows both numbers. When the optimum covers more, it names that team and says what
the suggested picks weighed instead.

**Explanations.** Each candidate lists matched skills and what each adds, needs they
don't cover, the formula with its terms and, when they weren't picked, one line on why
(already covered, no common free days, or fewer points).

## Project requirement extraction

`lib/project-analysis.ts`: the LLM (OpenRouter, JSON mode, temperature 0.2,
30 s timeout) proposes skills; each is accepted only if it resolves to a catalog
entry by slug, name or alias. Confidence is 0.95 when the description names the
skill outright, decreasing for later inferred picks. Any failure (missing key,
timeout, 429/5xx, invalid JSON) falls back to the deterministic resume matcher
over the description — it only returns skills the text actually names. Roles
(Frontend, Backend, Database, DevOps / Cloud, Data / ML, Mobile, Design,
Security, Blockchain) are inferred from the resulting skills.
