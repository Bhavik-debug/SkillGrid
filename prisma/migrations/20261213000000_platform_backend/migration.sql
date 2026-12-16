-- Platform backend: RBAC roles, invite expiry, notifications (+ preferences),
-- Postgres job queue, audit log, score history, and query-driven indexes.
-- Generated with `prisma migrate diff`, followed by hand-written SQL for the
-- invariants Prisma's schema language cannot express (partial unique
-- indexes, CHECK constraints) and the data clean-up they need first.

-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('TEAM_INVITE', 'JOIN_REQUEST', 'INVITE_ACCEPTED', 'INVITE_DECLINED', 'INVITE_EXPIRED', 'TEAM_MEMBER_JOINED', 'TEAM_MEMBER_LEFT', 'TEAM_MEMBER_REMOVED', 'TEAM_LEAD_CHANGED', 'HACKATHON_REMINDER', 'PEER_FEEDBACK_RECEIVED', 'SKILL_REQUEST_RESOLVED');

-- CreateEnum
CREATE TYPE "JobStatus" AS ENUM ('PENDING', 'RUNNING', 'SUCCEEDED', 'DEAD', 'CANCELLED');

-- AlterEnum
ALTER TYPE "InviteStatus" ADD VALUE 'EXPIRED';

-- DropIndex
DROP INDEX "evidence_records_userId_source_idx";

-- AlterTable
ALTER TABLE "team_invites" ADD COLUMN     "expiresAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "role" "UserRole" NOT NULL DEFAULT 'USER';

-- AlterTable (existing rows stay false until their next recompute;
-- run prisma/scripts/backfill-scores.ts to refresh everyone at once)
ALTER TABLE "skill_scores" ADD COLUMN     "verified" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "link" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "readAt" TIMESTAMP(3),
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "userId" TEXT NOT NULL,
    "type" "NotificationType" NOT NULL,
    "inApp" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("userId","type")
);

-- CreateTable
CREATE TABLE "jobs" (
    "id" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "status" "JobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "maxAttempts" INTEGER NOT NULL DEFAULT 5,
    "runAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedAt" TIMESTAMP(3),
    "lockedBy" TEXT,
    "lastError" TEXT,
    "dedupeKey" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "jobs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "action" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "metadata" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "score_history" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "evidenceScore" INTEGER NOT NULL,
    "skillCount" INTEGER NOT NULL,
    "verifiedCount" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "score_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notifications_dedupeKey_key" ON "notifications"("dedupeKey");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_id_idx" ON "notifications"("userId", "createdAt" DESC, "id");

-- CreateIndex
CREATE INDEX "notifications_userId_readAt_idx" ON "notifications"("userId", "readAt");

-- CreateIndex
CREATE INDEX "jobs_status_runAt_idx" ON "jobs"("status", "runAt");

-- CreateIndex
CREATE INDEX "jobs_type_status_idx" ON "jobs"("type", "status");

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_id_idx" ON "audit_logs"("createdAt", "id");

-- CreateIndex
CREATE INDEX "score_history_userId_createdAt_idx" ON "score_history"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "evidence_records_userId_source_createdAt_idx" ON "evidence_records"("userId", "source", "createdAt");

-- CreateIndex
CREATE INDEX "hackathons_visibility_startsAt_idx" ON "hackathons"("visibility", "startsAt");

-- CreateIndex
CREATE INDEX "hackathons_visibility_endsAt_idx" ON "hackathons"("visibility", "endsAt");

-- CreateIndex
CREATE INDEX "profiles_onboardingCompletedAt_evidenceScore_idx" ON "profiles"("onboardingCompletedAt", "evidenceScore");

-- CreateIndex
CREATE INDEX "team_invites_hackathonId_userId_status_idx" ON "team_invites"("hackathonId", "userId", "status");

-- CreateIndex
CREATE INDEX "team_invites_status_expiresAt_idx" ON "team_invites"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "team_invites_createdById_createdAt_idx" ON "team_invites"("createdById", "createdAt");

-- CreateIndex
CREATE INDEX "team_members_userId_idx" ON "team_members"("userId");

-- CreateIndex
CREATE INDEX "teams_hackathonId_listed_idx" ON "teams"("hackathonId", "listed");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_history" ADD CONSTRAINT "score_history_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Hand-written: data clean-up, then database-enforced invariants
-- ---------------------------------------------------------------------------

-- 1. At most one PENDING invite/request per (team, person).
--    Application code already serialises these with a row lock on the team;
--    the index makes the rule hold for any writer. Older duplicates (if any)
--    are cancelled first, keeping the newest.
UPDATE "team_invites" t
SET "status" = 'CANCELLED', "respondedAt" = NOW()
WHERE t."status" = 'PENDING'
  AND EXISTS (
    SELECT 1 FROM "team_invites" n
    WHERE n."teamId" = t."teamId" AND n."userId" = t."userId" AND n."status" = 'PENDING'
      AND (n."createdAt", n."id") > (t."createdAt", t."id")
  );
CREATE UNIQUE INDEX "team_invites_one_pending_per_team_user"
  ON "team_invites" ("teamId", "userId") WHERE "status" = 'PENDING';

-- Existing pending rows get the default 7-day expiry from now (never past
-- the hackathon's end), so nothing expires the moment this deploys.
UPDATE "team_invites" t
SET "expiresAt" = LEAST(NOW() + INTERVAL '7 days', h."endsAt")
FROM "hackathons" h
WHERE t."hackathonId" = h."id" AND t."status" = 'PENDING' AND t."expiresAt" IS NULL;

-- 2. Exactly one LEAD per team: at most one via a partial unique index
--    (at least one is maintained by lib/teams.ts in the same transaction).
--    Extra leads, if any, are demoted, keeping the earliest-joined.
UPDATE "team_members" m
SET "role" = 'MEMBER'
WHERE m."role" = 'LEAD'
  AND EXISTS (
    SELECT 1 FROM "team_members" o
    WHERE o."teamId" = m."teamId" AND o."role" = 'LEAD'
      AND (o."joinedAt", o."userId") < (m."joinedAt", m."userId")
  );
CREATE UNIQUE INDEX "team_members_one_lead_per_team"
  ON "team_members" ("teamId") WHERE "role" = 'LEAD';

-- 3. Job coalescing: at most one PENDING job per dedupe key. A RUNNING job
--    does not block a new PENDING one, so a change made while a job runs is
--    never lost.
CREATE UNIQUE INDEX "jobs_one_pending_per_dedupe_key"
  ON "jobs" ("dedupeKey") WHERE "status" = 'PENDING' AND "dedupeKey" IS NOT NULL;

-- The worker's claim query: due PENDING jobs in runAt order.
CREATE INDEX "jobs_pending_due" ON "jobs" ("runAt") WHERE "status" = 'PENDING';

-- Unread badge: count of a user's unread notifications.
CREATE INDEX "notifications_unread" ON "notifications" ("userId") WHERE "readAt" IS NULL;

-- 4. CHECK constraints. NOT VALID enforces them for every new or updated row
--    without failing the migration on historical rows imported from feeds;
--    VALIDATE CONSTRAINT can be run later once old data is confirmed clean.
ALTER TABLE "hackathons"
  ADD CONSTRAINT "hackathons_team_size_check"
  CHECK ("teamSizeMin" >= 1 AND "teamSizeMin" <= "teamSizeMax") NOT VALID;
ALTER TABLE "hackathons"
  ADD CONSTRAINT "hackathons_window_check" CHECK ("startsAt" <= "endsAt") NOT VALID;
ALTER TABLE "skill_scores"
  ADD CONSTRAINT "skill_scores_range_check" CHECK ("score" BETWEEN 0 AND 100) NOT VALID;
ALTER TABLE "profiles"
  ADD CONSTRAINT "profiles_evidence_score_range_check" CHECK ("evidenceScore" BETWEEN 0 AND 100) NOT VALID;
ALTER TABLE "peer_feedback"
  ADD CONSTRAINT "peer_feedback_not_self_check" CHECK ("fromUserId" <> "toUserId") NOT VALID;
ALTER TABLE "jobs"
  ADD CONSTRAINT "jobs_attempts_check" CHECK ("attempts" >= 0 AND "maxAttempts" >= 1);
