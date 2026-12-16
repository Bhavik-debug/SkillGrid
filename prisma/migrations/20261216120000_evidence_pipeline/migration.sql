-- Evidence pipeline: resumes as jobs, GitHub connections, the provenance
-- ledger, scoring versions, 1-5 peer ratings with comments, team priorities,
-- account suspension and demo markers.
--
-- Additive: no table or column is dropped and no row is deleted. The only
-- values rewritten are unsafe project links (section 3), and every link
-- removed is recorded in audit_logs first, so it can be put back.
-- Rolling back the app code needs no down migration except for peer_feedback
-- rows written by the new code with a null "fromUserId" (deleted accounts).

-- CreateEnum
CREATE TYPE "DayPart" AS ENUM ('MORNING', 'AFTERNOON', 'EVENING', 'NIGHT');

-- CreateEnum
CREATE TYPE "ResumeStatus" AS ENUM ('PENDING', 'PROCESSING', 'DONE', 'FAILED');

-- CreateEnum
CREATE TYPE "LedgerSource" AS ENUM ('SELF', 'RESUME', 'GITHUB', 'PEER');

-- CreateEnum
CREATE TYPE "GithubSyncStatus" AS ENUM ('PENDING', 'SYNCING', 'OK', 'FAILED');

-- CreateEnum
CREATE TYPE "ScoreReason" AS ENUM ('RESUME_CHANGED', 'GITHUB_SYNCED', 'PEER_FEEDBACK', 'SELF_RATING_CHANGED', 'ADMIN_CHANGE', 'POLICY_CHANGED', 'RECOMPUTED');

-- DropForeignKey
ALTER TABLE "peer_feedback" DROP CONSTRAINT "peer_feedback_fromUserId_fkey";

-- DropForeignKey
ALTER TABLE "teams" DROP CONSTRAINT "teams_createdById_fkey";

-- AlterTable
ALTER TABLE "hackathons" ADD COLUMN     "adminEditedAt" TIMESTAMP(3),
ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "peer_feedback" ADD COLUMN     "formerRater" TEXT,
ADD COLUMN     "rating" INTEGER,
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "fromUserId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "profiles" ADD COLUMN     "preferredHours" "DayPart"[] DEFAULT ARRAY[]::"DayPart"[],
ADD COLUMN     "scoringVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "timeZone" TEXT;

-- AlterTable
ALTER TABLE "score_history" ADD COLUMN     "reason" "ScoreReason" NOT NULL DEFAULT 'RECOMPUTED',
ADD COLUMN     "scoringVersion" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "skill_requests" ADD COLUMN     "rejectReason" TEXT;

-- AlterTable
ALTER TABLE "skill_scores" ADD COLUMN     "scoringVersion" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "selfOnly" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "teams" ADD COLUMN     "skillWeights" JSONB NOT NULL DEFAULT '{}',
ALTER COLUMN "createdById" DROP NOT NULL;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "lastActiveAt" TIMESTAMP(3),
ADD COLUMN     "suspendedAt" TIMESTAMP(3),
ADD COLUMN     "suspendedReason" TEXT;

-- CreateTable
CREATE TABLE "resumes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "filename" TEXT NOT NULL,
    "storageKey" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "status" "ResumeStatus" NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "requestId" TEXT,
    "skillsFound" INTEGER NOT NULL DEFAULT 0,
    "usedOcr" BOOLEAN NOT NULL DEFAULT false,
    "evidenceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processedAt" TIMESTAMP(3),

    CONSTRAINT "resumes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "skill_evidence" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "skillId" TEXT NOT NULL,
    "source" "LedgerSource" NOT NULL,
    "sourceRef" TEXT NOT NULL,
    "detail" JSONB NOT NULL DEFAULT '{}',
    "weight" DOUBLE PRECISION NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "extractorVersion" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "skill_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "github_connections" (
    "userId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "githubId" TEXT,
    "status" "GithubSyncStatus" NOT NULL DEFAULT 'PENDING',
    "lastSyncedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "requestId" TEXT,
    "etag" TEXT,
    "repoCount" INTEGER NOT NULL DEFAULT 0,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "github_connections_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "feedback_comments" (
    "id" TEXT NOT NULL,
    "hackathonId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "fromUserId" TEXT,
    "toUserId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "hiddenAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "feedback_comments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "resumes_evidenceId_key" ON "resumes"("evidenceId");

-- CreateIndex
CREATE INDEX "resumes_userId_createdAt_idx" ON "resumes"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "skill_evidence_userId_skillId_idx" ON "skill_evidence"("userId", "skillId");

-- CreateIndex
CREATE INDEX "skill_evidence_userId_source_supersededAt_idx" ON "skill_evidence"("userId", "source", "supersededAt");

-- CreateIndex
CREATE UNIQUE INDEX "github_connections_githubId_key" ON "github_connections"("githubId");

-- CreateIndex
CREATE INDEX "github_connections_status_lastSyncedAt_idx" ON "github_connections"("status", "lastSyncedAt");

-- CreateIndex
CREATE INDEX "feedback_comments_toUserId_createdAt_idx" ON "feedback_comments"("toUserId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "feedback_comments_teamId_fromUserId_toUserId_key" ON "feedback_comments"("teamId", "fromUserId", "toUserId");

-- CreateIndex
CREATE INDEX "profiles_interestTags_idx" ON "profiles" USING GIN ("interestTags");

-- AddForeignKey
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_evidence" ADD CONSTRAINT "skill_evidence_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "skill_evidence" ADD CONSTRAINT "skill_evidence_skillId_fkey" FOREIGN KEY ("skillId") REFERENCES "skills"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teams" ADD CONSTRAINT "teams_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "peer_feedback" ADD CONSTRAINT "peer_feedback_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_comments" ADD CONSTRAINT "feedback_comments_hackathonId_fkey" FOREIGN KEY ("hackathonId") REFERENCES "hackathons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_comments" ADD CONSTRAINT "feedback_comments_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "teams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_comments" ADD CONSTRAINT "feedback_comments_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedback_comments" ADD CONSTRAINT "feedback_comments_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- 1. Backfill
-- ---------------------------------------------------------------------------

-- Old peer ratings were three levels. Map them onto the 1-5 scale.
UPDATE "peer_feedback"
SET "rating" = CASE "level" WHEN 'BEGINNER' THEN 2 WHEN 'INTERMEDIATE' THEN 3 ELSE 5 END,
    "updatedAt" = "createdAt";
ALTER TABLE "peer_feedback" ALTER COLUMN "rating" SET NOT NULL;

-- A self-rating alone is worth at most 10 points, and any other source adds
-- more, so this identifies exactly the rows with nothing else behind them.
UPDATE "skill_scores" SET "selfOnly" = true WHERE "score" <= 10 AND NOT "verified";

-- Earlier resume uploads, so they appear with a status like new ones.
INSERT INTO "resumes" ("id", "userId", "filename", "storageKey", "sizeBytes", "status", "skillsFound", "usedOcr", "evidenceId", "createdAt", "processedAt")
SELECT gen_random_uuid()::text, e."userId",
       COALESCE(e."payload"->>'filename', 'resume.pdf'),
       COALESCE(e."payload"->>'fileUrl', ''),
       0, 'DONE',
       CASE WHEN jsonb_typeof(e."payload"->'extractedSkills') = 'array' THEN jsonb_array_length(e."payload"->'extractedSkills') ELSE 0 END,
       COALESCE((e."payload"->>'usedOcr')::boolean, false),
       e."id", e."createdAt", e."createdAt"
FROM "evidence_records" e
WHERE e."source" = 'RESUME';

-- Accounts already connected through OAuth.
INSERT INTO "github_connections" ("userId", "username", "status", "lastSyncedAt", "repoCount", "connectedAt")
SELECT DISTINCT ON (e."userId") e."userId", e."payload"->>'username', 'OK', e."createdAt",
       CASE WHEN jsonb_typeof(e."payload"->'reposScanned') = 'number' THEN (e."payload"->>'reposScanned')::int ELSE 0 END,
       e."createdAt"
FROM "evidence_records" e
WHERE e."source" = 'GITHUB' AND e."payload"->>'verified' = 'true' AND e."payload"->>'username' IS NOT NULL
ORDER BY e."userId", e."createdAt" DESC;

-- ---------------------------------------------------------------------------
-- 2. Rules Prisma's schema can't express
-- ---------------------------------------------------------------------------

ALTER TABLE "peer_feedback"
  ADD CONSTRAINT "peer_feedback_rating_check" CHECK ("rating" BETWEEN 1 AND 5);
ALTER TABLE "feedback_comments"
  ADD CONSTRAINT "feedback_comments_not_self_check" CHECK ("fromUserId" <> "toUserId"),
  ADD CONSTRAINT "feedback_comments_length_check" CHECK (char_length("body") BETWEEN 1 AND 500);
ALTER TABLE "skill_evidence"
  ADD CONSTRAINT "skill_evidence_weight_check" CHECK ("weight" BETWEEN 0 AND 1 AND "confidence" BETWEEN 0 AND 1);

-- One current ledger row per reason; superseded rows are unlimited.
CREATE UNIQUE INDEX "skill_evidence_current_key"
  ON "skill_evidence" ("userId", "skillId", "source", "sourceRef") WHERE "supersededAt" IS NULL;

-- ---------------------------------------------------------------------------
-- 3. Unsafe project links (audit BUG-02): javascript:, data:, anything not http(s)
-- ---------------------------------------------------------------------------

INSERT INTO "audit_logs" ("id", "actorId", "action", "entityType", "entityId", "metadata", "createdAt")
SELECT gen_random_uuid()::text, NULL, 'profile.unsafe_links_removed', 'user', p."userId",
       jsonb_build_object('removed', (SELECT jsonb_agg(l) FROM unnest(p."projectLinks") l WHERE l !~* '^https?://[^[:space:]/]'),
                          'migration', '20261216120000_evidence_pipeline'),
       CURRENT_TIMESTAMP
FROM "profiles" p
WHERE EXISTS (SELECT 1 FROM unnest(p."projectLinks") l WHERE l !~* '^https?://[^[:space:]/]');

UPDATE "profiles" p
SET "projectLinks" = COALESCE((SELECT array_agg(l ORDER BY ord) FROM unnest(p."projectLinks") WITH ORDINALITY t(l, ord)
                               WHERE l ~* '^https?://[^[:space:]/]'), ARRAY[]::text[])
WHERE EXISTS (SELECT 1 FROM unnest(p."projectLinks") l WHERE l !~* '^https?://[^[:space:]/]');

-- Last line of defence behind lib/schemas/url.ts: no writer can store one again.
CREATE FUNCTION "all_http_links"(links text[]) RETURNS boolean LANGUAGE sql IMMUTABLE AS
  $$ SELECT COALESCE(bool_and(l ~* '^https?://[^[:space:]/]'), true) FROM unnest(links) l $$;
ALTER TABLE "profiles"
  ADD CONSTRAINT "profiles_project_links_http_check" CHECK ("all_http_links"("projectLinks"));
