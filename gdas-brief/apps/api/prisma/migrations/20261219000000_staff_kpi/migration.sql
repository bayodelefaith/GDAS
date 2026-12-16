-- D43: staff KPI scorecards (the KPI proposal): scorecards, supervisor ratings, appeals and the Admin's targets.
-- CreateEnum
CREATE TYPE "KpiScorecardStatus" AS ENUM ('OPEN', 'FINAL');

-- CreateEnum
CREATE TYPE "KpiAppealStatus" AS ENUM ('OPEN', 'COMMENTED', 'CONFIRMED', 'CHANGED');

-- CreateTable
CREATE TABLE "kpi_scorecards" (
    "id" TEXT NOT NULL,
    "month" TEXT NOT NULL,
    "kpiRole" TEXT NOT NULL,
    "userId" TEXT,
    "employeeId" TEXT,
    "name" TEXT NOT NULL,
    "unitId" TEXT,
    "locationIds" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "status" "KpiScorecardStatus" NOT NULL DEFAULT 'OPEN',
    "trial" BOOLEAN NOT NULL DEFAULT false,
    "results" JSONB NOT NULL,
    "parts" JSONB NOT NULL,
    "total" DECIMAL(5,1),
    "rating" TEXT,
    "colour" TEXT,
    "complete" BOOLEAN NOT NULL DEFAULT false,
    "adjustedTotal" DECIMAL(5,1),
    "rules" JSONB NOT NULL,
    "computedAt" TIMESTAMP(3) NOT NULL,
    "finalisedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_scorecards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_ratings" (
    "id" TEXT NOT NULL,
    "scorecardId" TEXT NOT NULL,
    "raterId" TEXT NOT NULL,
    "points" JSONB NOT NULL,
    "quality" INTEGER,
    "comment" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_appeals" (
    "id" TEXT NOT NULL,
    "scorecardId" TEXT NOT NULL,
    "raisedById" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "status" "KpiAppealStatus" NOT NULL DEFAULT 'OPEN',
    "supervisorId" TEXT,
    "supervisorComment" TEXT,
    "supervisorAt" TIMESTAMP(3),
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionReason" TEXT,
    "totalBefore" DECIMAL(5,1),
    "totalAfter" DECIMAL(5,1),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_appeals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "kpi_targets" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL DEFAULT '',
    "fromMonth" TEXT NOT NULL,
    "value" DECIMAL(18,4) NOT NULL,
    "setById" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kpi_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "kpi_scorecards_month_kpiRole_idx" ON "kpi_scorecards"("month", "kpiRole");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_scorecards_month_userId_key" ON "kpi_scorecards"("month", "userId");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_scorecards_month_employeeId_key" ON "kpi_scorecards"("month", "employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_ratings_scorecardId_key" ON "kpi_ratings"("scorecardId");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_appeals_scorecardId_key" ON "kpi_appeals"("scorecardId");

-- CreateIndex
CREATE INDEX "kpi_appeals_status_idx" ON "kpi_appeals"("status");

-- CreateIndex
CREATE UNIQUE INDEX "kpi_targets_kind_subjectId_fromMonth_key" ON "kpi_targets"("kind", "subjectId", "fromMonth");

-- AddForeignKey
ALTER TABLE "kpi_ratings" ADD CONSTRAINT "kpi_ratings_scorecardId_fkey" FOREIGN KEY ("scorecardId") REFERENCES "kpi_scorecards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kpi_appeals" ADD CONSTRAINT "kpi_appeals_scorecardId_fkey" FOREIGN KEY ("scorecardId") REFERENCES "kpi_scorecards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A scorecard is for exactly one person: a user, or an employee who does not use the app.
ALTER TABLE "kpi_scorecards" ADD CONSTRAINT "kpi_scorecards_one_person" CHECK (("userId" IS NULL) <> ("employeeId" IS NULL));
