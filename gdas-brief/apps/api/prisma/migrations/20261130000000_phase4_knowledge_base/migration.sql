-- CreateEnum
CREATE TYPE "ProblemKind" AS ENUM ('PEST', 'DISEASE', 'WEED', 'DEFICIENCY', 'ANIMAL_DISEASE', 'PARASITE', 'OTHER');

-- CreateEnum
CREATE TYPE "MoaScheme" AS ENUM ('IRAC', 'FRAC', 'HRAC', 'ANTHELMINTIC', 'ANTIBIOTIC', 'ANTIPROTOZOAL', 'OTHER');

-- CreateEnum
CREATE TYPE "AdvisorySubject" AS ENUM ('CROP', 'ANIMAL');

-- CreateEnum
CREATE TYPE "FlagStatus" AS ENUM ('OPEN', 'RESOLVED', 'DISMISSED');

-- AlterTable
ALTER TABLE "active_ingredients" ADD COLUMN     "isDemo" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "moaGroup" TEXT,
ADD COLUMN     "moaScheme" "MoaScheme" NOT NULL DEFAULT 'OTHER',
ADD COLUMN     "notes" TEXT;

-- CreateTable
CREATE TABLE "crops" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "botanicalName" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crop_stages" (
    "id" TEXT NOT NULL,
    "cropId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crop_stages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "animal_species" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "animal_species_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "animal_classes" (
    "id" TEXT NOT NULL,
    "speciesId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "minWeightKg" DECIMAL(18,3),
    "maxWeightKg" DECIMAL(18,3),
    "minAgeDays" INTEGER,
    "maxAgeDays" INTEGER,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "animal_classes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problems" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ProblemKind" NOT NULL,
    "subject" "AdvisorySubject" NOT NULL,
    "description" TEXT,
    "photoFileIds" TEXT[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "problems_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problem_hosts" (
    "id" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "cropId" TEXT,
    "speciesId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_hosts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "symptoms" (
    "id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "subject" "AdvisorySubject" NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "symptoms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "problem_symptoms" (
    "id" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "symptomId" TEXT NOT NULL,
    "weight" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "problem_symptoms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "do_not_mix" (
    "id" TEXT NOT NULL,
    "ingredientAId" TEXT NOT NULL,
    "ingredientBId" TEXT NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "do_not_mix_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "protocols" (
    "id" TEXT NOT NULL,
    "problemId" TEXT NOT NULL,
    "subject" "AdvisorySubject" NOT NULL,
    "cropId" TEXT,
    "speciesId" TEXT,
    "stageIds" TEXT[],
    "animalClassIds" TEXT[],
    "productId" TEXT NOT NULL,
    "efficacyRating" INTEGER NOT NULL,
    "isFirstLine" BOOLEAN NOT NULL DEFAULT false,
    "dosePerKnapsack" DECIMAL(18,3),
    "dosePerKnapsackUom" "Uom",
    "knapsackLitres" DECIMAL(18,3),
    "sprayVolumeLitresPerHa" DECIMAL(18,3),
    "dosePerHa" DECIMAL(18,3),
    "dosePerHaUom" "Uom",
    "dosePerKgBw" DECIMAL(18,3),
    "dosePerKgBwUom" "Uom",
    "dosePerHead" DECIMAL(18,3),
    "dosePerHeadUom" "Uom",
    "route" TEXT,
    "durationDays" INTEGER,
    "intervalDays" INTEGER,
    "roundsRecommended" INTEGER,
    "maxApplicationsPerSeason" INTEGER,
    "phiDays" INTEGER,
    "reiHours" INTEGER,
    "withdrawalDaysMeat" INTEGER,
    "withdrawalDaysMilk" INTEGER,
    "withdrawalDaysEggs" INTEGER,
    "method" TEXT,
    "ppe" TEXT,
    "warnings" TEXT,
    "notes" TEXT,
    "sourceRef" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "reviewedAt" DATE,
    "reviewedById" TEXT,
    "nextReviewDue" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "protocols_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "protocol_revisions" (
    "id" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "changeNote" TEXT,

    CONSTRAINT "protocol_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "protocol_flags" (
    "id" TEXT NOT NULL,
    "protocolId" TEXT,
    "problemId" TEXT,
    "raisedById" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "status" "FlagStatus" NOT NULL DEFAULT 'OPEN',
    "resolvedById" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "resolutionNote" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "protocol_flags_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "crops_name_key" ON "crops"("name");

-- CreateIndex
CREATE UNIQUE INDEX "crop_stages_cropId_name_key" ON "crop_stages"("cropId", "name");

-- CreateIndex
CREATE UNIQUE INDEX "animal_species_name_key" ON "animal_species"("name");

-- CreateIndex
CREATE UNIQUE INDEX "animal_classes_speciesId_name_key" ON "animal_classes"("speciesId", "name");

-- CreateIndex
CREATE INDEX "problems_subject_isActive_idx" ON "problems"("subject", "isActive");

-- CreateIndex
CREATE UNIQUE INDEX "problems_name_subject_key" ON "problems"("name", "subject");

-- CreateIndex
CREATE INDEX "problem_hosts_problemId_idx" ON "problem_hosts"("problemId");

-- CreateIndex
CREATE INDEX "problem_hosts_cropId_idx" ON "problem_hosts"("cropId");

-- CreateIndex
CREATE INDEX "problem_hosts_speciesId_idx" ON "problem_hosts"("speciesId");

-- CreateIndex
CREATE UNIQUE INDEX "symptoms_description_subject_key" ON "symptoms"("description", "subject");

-- CreateIndex
CREATE INDEX "problem_symptoms_symptomId_idx" ON "problem_symptoms"("symptomId");

-- CreateIndex
CREATE UNIQUE INDEX "problem_symptoms_problemId_symptomId_key" ON "problem_symptoms"("problemId", "symptomId");

-- CreateIndex
CREATE INDEX "do_not_mix_ingredientBId_idx" ON "do_not_mix"("ingredientBId");

-- CreateIndex
CREATE UNIQUE INDEX "do_not_mix_ingredientAId_ingredientBId_key" ON "do_not_mix"("ingredientAId", "ingredientBId");

-- CreateIndex
CREATE INDEX "protocols_problemId_isActive_idx" ON "protocols"("problemId", "isActive");

-- CreateIndex
CREATE INDEX "protocols_productId_idx" ON "protocols"("productId");

-- CreateIndex
CREATE INDEX "protocols_cropId_idx" ON "protocols"("cropId");

-- CreateIndex
CREATE INDEX "protocols_speciesId_idx" ON "protocols"("speciesId");

-- CreateIndex
CREATE INDEX "protocols_isActive_nextReviewDue_idx" ON "protocols"("isActive", "nextReviewDue");

-- CreateIndex
CREATE UNIQUE INDEX "protocol_revisions_protocolId_version_key" ON "protocol_revisions"("protocolId", "version");

-- CreateIndex
CREATE INDEX "protocol_flags_status_idx" ON "protocol_flags"("status");

-- CreateIndex
CREATE INDEX "protocol_flags_protocolId_idx" ON "protocol_flags"("protocolId");

-- CreateIndex
CREATE INDEX "protocol_flags_problemId_idx" ON "protocol_flags"("problemId");

-- AddForeignKey
ALTER TABLE "crop_stages" ADD CONSTRAINT "crop_stages_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "crops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "animal_classes" ADD CONSTRAINT "animal_classes_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "animal_species"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_hosts" ADD CONSTRAINT "problem_hosts_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_hosts" ADD CONSTRAINT "problem_hosts_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "crops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_hosts" ADD CONSTRAINT "problem_hosts_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "animal_species"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_symptoms" ADD CONSTRAINT "problem_symptoms_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "problems"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "problem_symptoms" ADD CONSTRAINT "problem_symptoms_symptomId_fkey" FOREIGN KEY ("symptomId") REFERENCES "symptoms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "do_not_mix" ADD CONSTRAINT "do_not_mix_ingredientAId_fkey" FOREIGN KEY ("ingredientAId") REFERENCES "active_ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "do_not_mix" ADD CONSTRAINT "do_not_mix_ingredientBId_fkey" FOREIGN KEY ("ingredientBId") REFERENCES "active_ingredients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "problems"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "crops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_speciesId_fkey" FOREIGN KEY ("speciesId") REFERENCES "animal_species"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocol_revisions" ADD CONSTRAINT "protocol_revisions_protocolId_fkey" FOREIGN KEY ("protocolId") REFERENCES "protocols"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocol_flags" ADD CONSTRAINT "protocol_flags_protocolId_fkey" FOREIGN KEY ("protocolId") REFERENCES "protocols"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "protocol_flags" ADD CONSTRAINT "protocol_flags_problemId_fkey" FOREIGN KEY ("problemId") REFERENCES "problems"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ------------------------------------------------------------------------------------------------------------------
-- Rules the database holds even if the code were wrong (docs/modules/advisory.md, docs/05 section 11).

-- A problem affects a crop or an animal species, never both and never neither; and each host is listed once.
ALTER TABLE "problem_hosts" ADD CONSTRAINT "problem_hosts_one_host"
  CHECK ((("cropId" IS NOT NULL)::int + ("speciesId" IS NOT NULL)::int) = 1);
CREATE UNIQUE INDEX "problem_hosts_problem_crop_key" ON "problem_hosts" ("problemId", "cropId") WHERE "cropId" IS NOT NULL;
CREATE UNIQUE INDEX "problem_hosts_problem_species_key" ON "problem_hosts" ("problemId", "speciesId") WHERE "speciesId" IS NOT NULL;

-- A symptom's weight is 1 (weak) to 5 (strong).
ALTER TABLE "problem_symptoms" ADD CONSTRAINT "problem_symptoms_weight_range" CHECK ("weight" BETWEEN 1 AND 5);

-- A pair that must not be mixed is stored once, smaller id first, so (A, B) and (B, A) cannot both exist.
ALTER TABLE "do_not_mix" ADD CONSTRAINT "do_not_mix_ordered" CHECK ("ingredientAId" < "ingredientBId");

-- Animal classes: a range never runs backwards and is never negative.
ALTER TABLE "animal_classes" ADD CONSTRAINT "animal_classes_ranges" CHECK (
  ("minWeightKg" IS NULL OR "minWeightKg" >= 0)
  AND ("maxWeightKg" IS NULL OR "maxWeightKg" >= 0)
  AND ("minWeightKg" IS NULL OR "maxWeightKg" IS NULL OR "minWeightKg" <= "maxWeightKg")
  AND ("minAgeDays" IS NULL OR "minAgeDays" >= 0)
  AND ("maxAgeDays" IS NULL OR "maxAgeDays" >= 0)
  AND ("minAgeDays" IS NULL OR "maxAgeDays" IS NULL OR "minAgeDays" <= "maxAgeDays")
);

-- Protocols. A crop protocol is for a crop and an animal protocol for a species, and each carries a dose for its own kind.
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_efficacy_range" CHECK ("efficacyRating" BETWEEN 1 AND 5);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_host_matches_subject" CHECK (
  ("subject" = 'CROP' AND "cropId" IS NOT NULL AND "speciesId" IS NULL)
  OR ("subject" = 'ANIMAL' AND "speciesId" IS NOT NULL AND "cropId" IS NULL)
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_has_crop_dose" CHECK (
  "subject" <> 'CROP' OR "dosePerKnapsack" IS NOT NULL OR "dosePerHa" IS NOT NULL
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_has_animal_dose" CHECK (
  "subject" <> 'ANIMAL' OR "dosePerKgBw" IS NOT NULL OR "dosePerHead" IS NOT NULL
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_stage_or_class_for_subject" CHECK (
  ("subject" = 'CROP' OR cardinality("stageIds") = 0)
  AND ("subject" = 'ANIMAL' OR cardinality("animalClassIds") = 0)
);
-- A dose always says in what unit, and a unit is never given without a dose.
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_dose_units" CHECK (
  (("dosePerKnapsack" IS NULL) = ("dosePerKnapsackUom" IS NULL))
  AND (("dosePerHa" IS NULL) = ("dosePerHaUom" IS NULL))
  AND (("dosePerKgBw" IS NULL) = ("dosePerKgBwUom" IS NULL))
  AND (("dosePerHead" IS NULL) = ("dosePerHeadUom" IS NULL))
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_positive_amounts" CHECK (
  ("dosePerKnapsack" IS NULL OR "dosePerKnapsack" > 0)
  AND ("dosePerHa" IS NULL OR "dosePerHa" > 0)
  AND ("dosePerKgBw" IS NULL OR "dosePerKgBw" > 0)
  AND ("dosePerHead" IS NULL OR "dosePerHead" > 0)
  AND ("knapsackLitres" IS NULL OR "knapsackLitres" > 0)
  AND ("sprayVolumeLitresPerHa" IS NULL OR "sprayVolumeLitresPerHa" > 0)
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_schedule_ranges" CHECK (
  ("durationDays" IS NULL OR "durationDays" >= 1)
  AND ("intervalDays" IS NULL OR "intervalDays" >= 1)
  AND ("roundsRecommended" IS NULL OR "roundsRecommended" >= 1)
  AND ("maxApplicationsPerSeason" IS NULL OR "maxApplicationsPerSeason" >= 1)
  AND ("phiDays" IS NULL OR "phiDays" >= 0)
  AND ("reiHours" IS NULL OR "reiHours" >= 0)
  AND ("withdrawalDaysMeat" IS NULL OR "withdrawalDaysMeat" >= 0)
  AND ("withdrawalDaysMilk" IS NULL OR "withdrawalDaysMilk" >= 0)
  AND ("withdrawalDaysEggs" IS NULL OR "withdrawalDaysEggs" >= 0)
);
ALTER TABLE "protocols" ADD CONSTRAINT "protocols_version_and_review" CHECK (
  "version" >= 1 AND ("reviewedAt" IS NULL OR "nextReviewDue" IS NULL OR "nextReviewDue" >= "reviewedAt")
);

-- What a protocol looked like before each edit is history: it can be added to, never changed or removed.
ALTER TABLE "protocol_revisions" ADD CONSTRAINT "protocol_revisions_version_positive" CHECK ("version" >= 1);
CREATE TRIGGER protocol_revisions_append_only BEFORE UPDATE OR DELETE ON "protocol_revisions"
  FOR EACH ROW EXECUTE FUNCTION gdas_reject_mutation();
CREATE TRIGGER protocol_revisions_no_truncate BEFORE TRUNCATE ON "protocol_revisions"
  FOR EACH STATEMENT EXECUTE FUNCTION gdas_reject_mutation();

-- A flag is about a protocol or a problem; once closed it says who closed it and when, and an open one has not been closed.
ALTER TABLE "protocol_flags" ADD CONSTRAINT "protocol_flags_has_subject" CHECK ("protocolId" IS NOT NULL OR "problemId" IS NOT NULL);
ALTER TABLE "protocol_flags" ADD CONSTRAINT "protocol_flags_closed_has_who" CHECK (
  ("status" = 'OPEN' AND "resolvedById" IS NULL AND "resolvedAt" IS NULL)
  OR ("status" <> 'OPEN' AND "resolvedById" IS NOT NULL AND "resolvedAt" IS NOT NULL)
);
