-- CreateEnum
CREATE TYPE "ReturnStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'COMPLETED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RefundMethod" AS ENUM ('CASH', 'TRANSFER', 'CARD', 'CREDIT_NOTE');

-- CreateEnum
CREATE TYPE "DocumentStatus" AS ENUM ('QUEUED', 'RENDERING', 'READY', 'FAILED');

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "receiptPrintedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "sale_returns" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "saleId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "shiftId" TEXT,
    "status" "ReturnStatus" NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL,
    "refundAmount" DECIMAL(18,2) NOT NULL,
    "refundMethod" "RefundMethod" NOT NULL,
    "refundMoney" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "creditNoteAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "approvalId" TEXT,
    "processedById" TEXT NOT NULL,
    "completedAt" TIMESTAMP(3),
    "businessDate" DATE,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_lines" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "saleLineId" TEXT NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "qtyBase" DECIMAL(18,3) NOT NULL,
    "restock" BOOLEAN NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "sale_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "receipt_reprints" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "byId" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,

    CONSTRAINT "receipt_reprints_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "generated_documents" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "params" JSONB,
    "status" "DocumentStatus" NOT NULL DEFAULT 'QUEUED',
    "fileId" TEXT,
    "error" TEXT,
    "requestedById" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "generated_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sale_returns_number_key" ON "sale_returns"("number");

-- CreateIndex
CREATE INDEX "sale_returns_saleId_idx" ON "sale_returns"("saleId");

-- CreateIndex
CREATE INDEX "sale_returns_locationId_businessDate_idx" ON "sale_returns"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "sale_returns_shiftId_idx" ON "sale_returns"("shiftId");

-- CreateIndex
CREATE INDEX "sale_returns_status_idx" ON "sale_returns"("status");

-- CreateIndex
CREATE INDEX "sale_return_lines_saleLineId_idx" ON "sale_return_lines"("saleLineId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_lines_returnId_saleLineId_key" ON "sale_return_lines"("returnId", "saleLineId");

-- CreateIndex
CREATE INDEX "receipt_reprints_saleId_idx" ON "receipt_reprints"("saleId");

-- CreateIndex
CREATE INDEX "generated_documents_kind_entityId_idx" ON "generated_documents"("kind", "entityId");

-- CreateIndex
CREATE INDEX "generated_documents_requestedById_idx" ON "generated_documents"("requestedById");

-- CreateIndex
CREATE INDEX "generated_documents_status_idx" ON "generated_documents"("status");

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_lines" ADD CONSTRAINT "sale_return_lines_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "sale_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_lines" ADD CONSTRAINT "sale_return_lines_saleLineId_fkey" FOREIGN KEY ("saleLineId") REFERENCES "sale_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_reprints" ADD CONSTRAINT "receipt_reprints_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Money and quantity sanity (docs/04 §14). A completed return always has its number and a refund that adds up.
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_amounts_nonneg"
  CHECK ("refundAmount" > 0 AND "refundMoney" >= 0 AND "creditNoteAmount" >= 0);
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_completed_is_whole"
  CHECK ("status" <> 'COMPLETED' OR ("number" IS NOT NULL AND "completedAt" IS NOT NULL AND "businessDate" IS NOT NULL AND "refundMoney" + "creditNoteAmount" = "refundAmount"));
-- Cash comes back only for a cash refund; a credit note never pays money out.
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_credit_note_pays_no_money"
  CHECK ("refundMethod" <> 'CREDIT_NOTE' OR "refundMoney" = 0);
ALTER TABLE "sale_return_lines" ADD CONSTRAINT "sale_return_lines_qty_positive" CHECK ("qty" > 0 AND "qtyBase" > 0 AND "amount" >= 0);
ALTER TABLE "receipt_reprints" ADD CONSTRAINT "receipt_reprints_reason_given" CHECK (length(btrim("reason")) > 0);
ALTER TABLE "generated_documents" ADD CONSTRAINT "generated_documents_attempts_nonneg" CHECK ("attempts" >= 0);
