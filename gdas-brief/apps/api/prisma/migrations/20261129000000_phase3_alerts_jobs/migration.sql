-- CreateEnum
CREATE TYPE "JobTrigger" AS ENUM ('SCHEDULE', 'MANUAL');

-- CreateEnum
CREATE TYPE "JobRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED');

-- AlterTable
ALTER TABLE "alert_states" ADD COLUMN     "notifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "alert_dispatches" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "alert_dispatches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_runs" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "trigger" "JobTrigger" NOT NULL,
    "status" "JobRunStatus" NOT NULL DEFAULT 'QUEUED',
    "triggeredById" TEXT,
    "queuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "alert_dispatches_key_key" ON "alert_dispatches"("key");

-- CreateIndex
CREATE INDEX "alert_dispatches_createdAt_idx" ON "alert_dispatches"("createdAt");

-- CreateIndex
CREATE INDEX "job_runs_name_queuedAt_idx" ON "job_runs"("name", "queuedAt");

-- CreateIndex
CREATE INDEX "job_runs_status_idx" ON "job_runs"("status");

-- CreateIndex
CREATE INDEX "outbound_messages_providerMessageId_idx" ON "outbound_messages"("providerMessageId");

-- Rules the database holds even if the code were wrong.
-- (The rule that only one alert can be open per kind, product, place and batch already exists as
-- "alert_states_one_open_key" from the first migrations; the code relies on it with skipDuplicates.)
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_finished_after_started" CHECK (
  "finishedAt" IS NULL OR "startedAt" IS NULL OR "finishedAt" >= "startedAt"
);
ALTER TABLE "job_runs" ADD CONSTRAINT "job_runs_failed_has_error" CHECK ("status" <> 'FAILED' OR "error" IS NOT NULL);
