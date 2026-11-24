-- CreateEnum
CREATE TYPE "PrescriptionStatus" AS ENUM ('DRAFT', 'AWAITING_CONFIRMATION', 'ISSUED', 'CANCELLED');

-- CreateTable
CREATE TABLE "prescriptions" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "consultationId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "status" "PrescriptionStatus" NOT NULL DEFAULT 'DRAFT',
    "requiresAdminConfirmation" BOOLEAN NOT NULL DEFAULT false,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "issuedById" TEXT,
    "issuedAt" TIMESTAMP(3),
    "followUpDate" DATE,
    "safetyStatement" TEXT NOT NULL,
    "animalSafetyStatement" TEXT,
    "notes" TEXT,
    "emailedAt" TIMESTAMP(3),
    "pdfFileId" TEXT,
    "saleId" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "prescriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "prescription_lines" (
    "id" TEXT NOT NULL,
    "prescriptionId" TEXT NOT NULL,
    "protocolId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "packId" TEXT,
    "doseSnapshot" JSONB NOT NULL,
    "qtyPerApplicationBase" DECIMAL(18,3) NOT NULL,
    "rounds" INTEGER NOT NULL,
    "totalQtyBase" DECIMAL(18,3) NOT NULL,
    "packsToBuy" INTEGER NOT NULL,
    "instructions" TEXT NOT NULL DEFAULT '',
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "sortOrder" INTEGER NOT NULL,

    CONSTRAINT "prescription_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_number_key" ON "prescriptions"("number");

-- CreateIndex
CREATE UNIQUE INDEX "prescriptions_consultationId_key" ON "prescriptions"("consultationId");

-- CreateIndex
CREATE INDEX "prescriptions_status_idx" ON "prescriptions"("status");

-- CreateIndex
CREATE INDEX "prescriptions_createdById_idx" ON "prescriptions"("createdById");

-- CreateIndex
CREATE INDEX "prescription_lines_productId_idx" ON "prescription_lines"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "prescription_lines_prescriptionId_protocolId_key" ON "prescription_lines"("prescriptionId", "protocolId");

-- CreateIndex
CREATE INDEX "sale_lines_prescriptionLineId_idx" ON "sale_lines"("prescriptionLineId");

-- CreateIndex
CREATE INDEX "sales_prescriptionId_idx" ON "sales"("prescriptionId");

-- AddForeignKey
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_consultationId_fkey" FOREIGN KEY ("consultationId") REFERENCES "consultations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_lines" ADD CONSTRAINT "prescription_lines_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_lines" ADD CONSTRAINT "prescription_lines_protocolId_fkey" FOREIGN KEY ("protocolId") REFERENCES "protocols"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_lines" ADD CONSTRAINT "prescription_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "prescription_lines" ADD CONSTRAINT "prescription_lines_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_prescriptionId_fkey" FOREIGN KEY ("prescriptionId") REFERENCES "prescriptions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_prescriptionLineId_fkey" FOREIGN KEY ("prescriptionLineId") REFERENCES "prescription_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ------------------------------------------------------------------------------------------------------------------
-- Rules the database holds even if the code were wrong (docs/modules/advisory.md section 3).

-- Only an issued prescription has a number, an issue date and an issuer; nothing is numbered before it is issued.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_issue_fields" CHECK (
  ("number" IS NULL AND "issuedAt" IS NULL AND "issuedById" IS NULL AND "status" <> 'ISSUED')
  OR ("number" IS NOT NULL AND "issuedAt" IS NOT NULL AND "issuedById" IS NOT NULL)
);
-- A prescription that needs an Admin's confirmation cannot be issued without it; who and when go together.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_confirmation" CHECK (
  (("confirmedById" IS NULL) = ("confirmedAt" IS NULL))
  AND ("status" <> 'ISSUED' OR "requiresAdminConfirmation" = false OR "confirmedAt" IS NOT NULL)
);
-- A cancelled prescription says who cancelled it, when and why.
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_cancelled" CHECK (
  ("status" = 'CANCELLED' AND "cancelledAt" IS NOT NULL AND "cancelledById" IS NOT NULL
     AND "cancelReason" IS NOT NULL AND length(trim("cancelReason")) > 0)
  OR ("status" <> 'CANCELLED' AND "cancelledAt" IS NULL)
);
ALTER TABLE "prescriptions" ADD CONSTRAINT "prescriptions_version" CHECK ("version" >= 1);

ALTER TABLE "prescription_lines" ADD CONSTRAINT "prescription_lines_amounts" CHECK (
  "rounds" >= 1 AND "packsToBuy" >= 1 AND "qtyPerApplicationBase" > 0 AND "totalQtyBase" > 0
);

-- Once a prescription has been issued, what it prescribed is history: its lines can be read but never changed or removed.
CREATE FUNCTION gdas_guard_issued_prescription_lines() RETURNS trigger AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM "prescriptions" WHERE "id" = OLD."prescriptionId" AND "issuedAt" IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'The lines of an issued prescription cannot be changed or removed';
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER prescription_lines_issued_guard BEFORE UPDATE OR DELETE ON "prescription_lines"
  FOR EACH ROW EXECUTE FUNCTION gdas_guard_issued_prescription_lines();

-- Nor can the issued prescription's own number, issue date or follow-through fields be rewritten once set.
CREATE FUNCTION gdas_guard_issued_prescription() RETURNS trigger AS $$
BEGIN
  IF OLD."issuedAt" IS NOT NULL AND (
    NEW."number" IS DISTINCT FROM OLD."number"
    OR NEW."issuedAt" IS DISTINCT FROM OLD."issuedAt"
    OR NEW."issuedById" IS DISTINCT FROM OLD."issuedById"
    OR NEW."consultationId" IS DISTINCT FROM OLD."consultationId"
    OR NEW."safetyStatement" IS DISTINCT FROM OLD."safetyStatement"
  ) THEN
    RAISE EXCEPTION 'An issued prescription cannot be rewritten';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER prescriptions_issued_guard BEFORE UPDATE ON "prescriptions"
  FOR EACH ROW EXECUTE FUNCTION gdas_guard_issued_prescription();
