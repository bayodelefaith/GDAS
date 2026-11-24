-- CreateEnum
CREATE TYPE "FollowUpStatus" AS ENUM ('DUE', 'DONE', 'SKIPPED');

-- CreateEnum
CREATE TYPE "Outcome" AS ENUM ('NOT_RECORDED', 'RESOLVED', 'IMPROVED', 'NO_CHANGE', 'WORSE');

-- CreateTable
CREATE TABLE "follow_ups" (
    "id" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "dueDate" DATE NOT NULL,
    "status" "FollowUpStatus" NOT NULL DEFAULT 'DUE',
    "outcome" "Outcome" NOT NULL DEFAULT 'NOT_RECORDED',
    "notes" TEXT,
    "recordedById" TEXT,
    "recordedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "follow_ups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "follow_ups_prescriptionId_key" ON "follow_ups"("prescriptionId");

-- CreateIndex
CREATE INDEX "follow_ups_status_dueDate_idx" ON "follow_ups"("status", "dueDate");

-- AddForeignKey
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------------------------------------------------------
-- Rules the database holds even if the code were wrong (docs/modules/advisory.md section 5).

-- A follow-up still due has no outcome and nobody recorded it; a finished one says what happened, who recorded it and when;
-- a skipped one says why.
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_state" CHECK (
  ("status" = 'DUE' AND "outcome" = 'NOT_RECORDED' AND "recordedById" IS NULL AND "recordedAt" IS NULL)
  OR ("status" = 'DONE' AND "outcome" <> 'NOT_RECORDED' AND "recordedById" IS NOT NULL AND "recordedAt" IS NOT NULL)
  OR ("status" = 'SKIPPED' AND "outcome" = 'NOT_RECORDED' AND "recordedById" IS NOT NULL AND "recordedAt" IS NOT NULL
      AND "notes" IS NOT NULL AND length(trim("notes")) > 0)
);
ALTER TABLE "follow_ups" ADD CONSTRAINT "follow_ups_version" CHECK ("version" >= 1);

-- Prescriptions issued before follow-ups existed get theirs now, due on the date they asked for, or a week after issue.
INSERT INTO "follow_ups" ("id", "prescriptionId", "dueDate", "updatedAt")
SELECT 'fu_' || p."id", p."id", COALESCE(p."followUpDate", (p."issuedAt" AT TIME ZONE 'Africa/Lagos')::date + 7), now()
FROM "prescriptions" p WHERE p."status" = 'ISSUED';
