-- Data fixes only: no table or column changes, so the previous release keeps working.

-- 1. Time zones saved under names IANA has replaced.
UPDATE "profiles" AS p SET "timeZone" = r.new
FROM (VALUES
  ('Africa/Asmera', 'Africa/Asmara'),
  ('America/Buenos_Aires', 'America/Argentina/Buenos_Aires'),
  ('America/Catamarca', 'America/Argentina/Catamarca'),
  ('America/Coral_Harbour', 'America/Atikokan'),
  ('America/Cordoba', 'America/Argentina/Cordoba'),
  ('America/Godthab', 'America/Nuuk'),
  ('America/Indianapolis', 'America/Indiana/Indianapolis'),
  ('America/Jujuy', 'America/Argentina/Jujuy'),
  ('America/Louisville', 'America/Kentucky/Louisville'),
  ('America/Mendoza', 'America/Argentina/Mendoza'),
  ('Asia/Calcutta', 'Asia/Kolkata'),
  ('Asia/Katmandu', 'Asia/Kathmandu'),
  ('Asia/Rangoon', 'Asia/Yangon'),
  ('Asia/Saigon', 'Asia/Ho_Chi_Minh'),
  ('Atlantic/Faeroe', 'Atlantic/Faroe'),
  ('Europe/Kiev', 'Europe/Kyiv'),
  ('Pacific/Enderbury', 'Pacific/Kanton'),
  ('Pacific/Ponape', 'Pacific/Pohnpei'),
  ('Pacific/Truk', 'Pacific/Chuuk')
) AS r(old, new)
WHERE p."timeZone" = r.old;

-- 2. Resume skill "Git" that came only from a GitHub, GitLab or Bitbucket link.
-- The line it was found on is stored; keep it when that line really says "Git",
-- or when a skills list names it too (confidence 0.9).
-- What was removed is recorded first.
CREATE TEMP TABLE false_git AS
SELECT e."id", e."userId", s.item->>'snippet' AS snippet
FROM "evidence_records" e
CROSS JOIN LATERAL jsonb_array_elements(
  CASE WHEN jsonb_typeof(e."payload"->'skillEvidence') = 'array' THEN e."payload"->'skillEvidence' ELSE '[]'::jsonb END
) AS s(item)
WHERE e."source" = 'RESUME'
  AND s.item->>'slug' = 'git'
  AND COALESCE(s.item->>'snippet', '') ~* '(github|gitlab|bitbucket)'
  AND COALESCE(s.item->>'snippet', '') !~* '\mgit\M'
  AND COALESCE((s.item->>'confidence')::float, 0) < 0.9;

INSERT INTO "audit_logs" ("id", "action", "entityType", "entityId", "metadata")
SELECT gen_random_uuid()::text, 'evidence.false_git_removed', 'evidence', f."id",
       jsonb_build_object('userId', f."userId", 'snippet', f.snippet, 'migration', '20261217120000_time_zone_names_and_git_evidence')
FROM false_git f;

UPDATE "evidence_records" e SET "payload" = jsonb_set(
  jsonb_set(e."payload", '{skillEvidence}', (
    SELECT COALESCE(jsonb_agg(i ORDER BY n), '[]'::jsonb) FROM jsonb_array_elements(e."payload"->'skillEvidence') WITH ORDINALITY AS t(i, n) WHERE i->>'slug' <> 'git'
  )),
  '{extractedSkills}', COALESCE(e."payload"->'extractedSkills', '[]'::jsonb) - 'git'
)
FROM false_git f WHERE e."id" = f."id";

UPDATE "resumes" r SET "skillsFound" = GREATEST(0, r."skillsFound" - 1) FROM false_git f WHERE r."evidenceId" = f."id";

-- Their scores were computed with it: version 0 makes the scores.policy job recompute them.
UPDATE "profiles" p SET "scoringVersion" = 0 FROM false_git f WHERE p."userId" = f."userId";

DROP TABLE false_git;
