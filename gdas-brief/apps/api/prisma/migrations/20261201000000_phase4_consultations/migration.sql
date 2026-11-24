-- CreateEnum
CREATE TYPE "ConsultationStatus" AS ENUM ('DRAFT', 'PRESCRIBED', 'CLOSED_NO_PRESCRIPTION', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FarmSizeUom" AS ENUM ('HA', 'ACRE', 'M2', 'PLOT');

-- CreateEnum
CREATE TYPE "ProblemSeverity" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateTable
CREATE TABLE "consultations" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "customerId" TEXT,
    "locationId" TEXT NOT NULL,
    "advisorId" TEXT NOT NULL,
    "subject" "AdvisorySubject" NOT NULL,
    "farmId" TEXT,
    "cropCycleId" TEXT,
    "cropId" TEXT,
    "stageId" TEXT,
    "varietyText" TEXT,
    "farmSize" DECIMAL(18,3),
    "farmSizeUom" "FarmSizeUom",
    "plotSizeM2" DECIMAL(18,3),
    "speciesId" TEXT,
    "animalClassId" TEXT,
    "animalCount" INTEGER,
    "avgWeightKg" DECIMAL(18,3),
    "ageText" TEXT,
    "symptomIds" TEXT[],
    "extraSymptomsText" TEXT,
    "photoFileIds" TEXT[],
    "severity" "ProblemSeverity",
    "spreadPct" INTEGER,
    "previousTreatmentsText" TEXT,
    "plannedHarvestDate" DATE,
    "suggestedProblems" JSONB NOT NULL DEFAULT '[]',
    "confirmedProblemId" TEXT,
    "status" "ConsultationStatus" NOT NULL DEFAULT 'DRAFT',
    "closeReason" TEXT,
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "consultations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "consultations_number_key" ON "consultations"("number");

-- CreateIndex
CREATE INDEX "consultations_locationId_status_idx" ON "consultations"("locationId", "status");

-- CreateIndex
CREATE INDEX "consultations_customerId_idx" ON "consultations"("customerId");

-- CreateIndex
CREATE INDEX "consultations_advisorId_idx" ON "consultations"("advisorId");

-- CreateIndex
CREATE INDEX "consultations_createdAt_idx" ON "consultations"("createdAt");

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "crops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_stageId_fkey" FOREIGN KEY ("stageId") REFERENCES "crop_stages"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "animal_species"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_animalClassId_fkey" FOREIGN KEY ("animalClassId") REFERENCES "animal_classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_confirmedProblemId_fkey" FOREIGN KEY ("confirmedProblemId") REFERENCES "problems"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------------------------------------------------------
-- Rules the database holds even if the code were wrong (docs/modules/advisory.md section 3).

-- A crop consultation carries a crop and no animal details; an animal consultation a species and no crop details.
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_host_matches_subject" CHECK (
  ("subject" = 'CROP' AND "cropId" IS NOT NULL AND "speciesId" IS NULL AND "animalClassId" IS NULL
     AND "animalCount" IS NULL AND "avgWeightKg" IS NULL)
  OR ("subject" = 'ANIMAL' AND "speciesId" IS NOT NULL AND "cropId" IS NULL AND "stageId" IS NULL
     AND "farmSize" IS NULL AND "farmSizeUom" IS NULL AND "plotSizeM2" IS NULL AND "plannedHarvestDate" IS NULL)
);

-- A farm size always has its unit, a plot needs the plot's size, and sizes and counts are above zero.
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_farm_size" CHECK (
  (("farmSize" IS NULL) = ("farmSizeUom" IS NULL))
  AND ("farmSize" IS NULL OR "farmSize" > 0)
  AND ("farmSizeUom" IS DISTINCT FROM 'PLOT' OR ("plotSizeM2" IS NOT NULL AND "plotSizeM2" > 0))
  AND ("plotSizeM2" IS NULL OR "plotSizeM2" > 0)
);
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_animals" CHECK (
  ("animalCount" IS NULL OR "animalCount" >= 1) AND ("avgWeightKg" IS NULL OR "avgWeightKg" > 0)
);
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_spread_pct" CHECK ("spreadPct" IS NULL OR "spreadPct" BETWEEN 0 AND 100);

-- A consultation closed without a prescription says why; version starts at 1.
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_close_reason" CHECK (
  "status" NOT IN ('CLOSED_NO_PRESCRIPTION', 'CANCELLED') OR ("closeReason" IS NOT NULL AND length(trim("closeReason")) > 0)
);
ALTER TABLE "consultations" ADD CONSTRAINT "consultations_version" CHECK ("version" >= 1);
