-- D32 (docs/13 #9): at cycle close, earlier share-outs to a store or supply are re-valued at the cycle's final cost per
-- kg; the difference is posted between the farm and the receiving unit, one row per share-out.
CREATE TABLE "cycle_true_ups" (
    "id" TEXT NOT NULL,
    "cropCycleId" TEXT NOT NULL,
    "allocationId" TEXT NOT NULL,
    "fromUnitId" TEXT NOT NULL,
    "toUnitId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "valuedAt" DECIMAL(18,4) NOT NULL,
    "finalUnitCost" DECIMAL(18,4) NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cycle_true_ups_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "cycle_true_ups_cropCycleId_idx" ON "cycle_true_ups"("cropCycleId");
CREATE INDEX "cycle_true_ups_allocationId_idx" ON "cycle_true_ups"("allocationId");
CREATE INDEX "cycle_true_ups_date_idx" ON "cycle_true_ups"("date");
