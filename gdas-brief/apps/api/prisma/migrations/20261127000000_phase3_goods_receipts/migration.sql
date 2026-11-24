-- CreateEnum
CREATE TYPE "GrnStatus" AS ENUM ('DRAFT', 'POSTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "GrnCondition" AS ENUM ('OK', 'SHORT', 'DAMAGED', 'WRONG_ITEM', 'EXPIRED');

-- CreateEnum
CREATE TYPE "VendorReturnStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'COMPLETED', 'CANCELLED');

-- CreateTable
CREATE TABLE "goods_receipts" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "poId" TEXT,
    "vendorId" TEXT NOT NULL,
    "locationId" TEXT,
    "toPiggery" BOOLEAN NOT NULL DEFAULT false,
    "status" "GrnStatus" NOT NULL DEFAULT 'DRAFT',
    "receivedById" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3),
    "businessDate" DATE,
    "vendorInvoiceNo" TEXT,
    "deliveryNoteNo" TEXT,
    "notes" TEXT,
    "overReceiptReason" TEXT,
    "costConfirmed" BOOLEAN NOT NULL DEFAULT false,
    "costConfirmedById" TEXT,
    "costConfirmedAt" TIMESTAMP(3),
    "pdfFileId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "goods_receipts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "goods_receipt_lines" (
    "id" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "poLineId" TEXT,
    "productId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "qtyPacks" DECIMAL(18,3) NOT NULL,
    "qtyBase" DECIMAL(18,3) NOT NULL,
    "batchNo" TEXT,
    "expiryDate" DATE,
    "batchId" TEXT,
    "unitCostPerBase" DECIMAL(18,4),
    "condition" "GrnCondition" NOT NULL DEFAULT 'OK',
    "note" TEXT,
    "photoFileIds" TEXT[],
    "movementId" TEXT,

    CONSTRAINT "goods_receipt_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_returns" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "vendorId" TEXT NOT NULL,
    "grnId" TEXT,
    "locationId" TEXT NOT NULL,
    "status" "VendorReturnStatus" NOT NULL DEFAULT 'DRAFT',
    "reason" TEXT NOT NULL,
    "creditAmount" DECIMAL(18,2),
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_return_lines" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "batchId" TEXT,
    "qtyBase" DECIMAL(18,3) NOT NULL,
    "unitCost" DECIMAL(18,4),
    "movementId" TEXT,

    CONSTRAINT "vendor_return_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_credit_notes" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "vendorReturnId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "appliedAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_credit_notes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cost_adjustments" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "grnLineId" TEXT,
    "amount" DECIMAL(18,2) NOT NULL,
    "qtyOnHandAtAdjust" DECIMAL(18,3) NOT NULL,
    "avgBefore" DECIMAL(18,4) NOT NULL,
    "avgAfter" DECIMAL(18,4) NOT NULL,
    "varianceAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cost_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipts_number_key" ON "goods_receipts"("number");

-- CreateIndex
CREATE INDEX "goods_receipts_poId_idx" ON "goods_receipts"("poId");

-- CreateIndex
CREATE INDEX "goods_receipts_vendorId_idx" ON "goods_receipts"("vendorId");

-- CreateIndex
CREATE INDEX "goods_receipts_locationId_businessDate_idx" ON "goods_receipts"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "goods_receipts_status_idx" ON "goods_receipts"("status");

-- CreateIndex
CREATE INDEX "goods_receipt_lines_productId_idx" ON "goods_receipt_lines"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_receipt_lines_grnId_lineNo_key" ON "goods_receipt_lines"("grnId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_returns_number_key" ON "vendor_returns"("number");

-- CreateIndex
CREATE INDEX "vendor_returns_vendorId_idx" ON "vendor_returns"("vendorId");

-- CreateIndex
CREATE INDEX "vendor_returns_status_idx" ON "vendor_returns"("status");

-- CreateIndex
CREATE INDEX "vendor_credit_notes_vendorId_idx" ON "vendor_credit_notes"("vendorId");

-- CreateIndex
CREATE INDEX "cost_adjustments_productId_locationId_idx" ON "cost_adjustments"("productId", "locationId");

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipts" ADD CONSTRAINT "goods_receipts_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "goods_receipts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_poLineId_fkey" FOREIGN KEY ("poLineId") REFERENCES "purchase_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "goods_receipt_lines_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_returns" ADD CONSTRAINT "vendor_returns_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_returns" ADD CONSTRAINT "vendor_returns_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return_lines" ADD CONSTRAINT "vendor_return_lines_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "vendor_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return_lines" ADD CONSTRAINT "vendor_return_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_return_lines" ADD CONSTRAINT "vendor_return_lines_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credit_notes" ADD CONSTRAINT "vendor_credit_notes_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credit_notes" ADD CONSTRAINT "vendor_credit_notes_vendorReturnId_fkey" FOREIGN KEY ("vendorReturnId") REFERENCES "vendor_returns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_adjustments" ADD CONSTRAINT "cost_adjustments_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cost_adjustments" ADD CONSTRAINT "cost_adjustments_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database holds even if the code were wrong (docs/modules/purchasing §3 and §4).
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "grn_lines_qty_not_negative" CHECK ("qtyPacks" >= 0 AND "qtyBase" >= 0);
-- Nothing arrived is only recorded with a reason: a condition other than OK and a note saying what happened.
ALTER TABLE "goods_receipt_lines" ADD CONSTRAINT "grn_lines_nothing_received_needs_reason" CHECK ("qtyBase" > 0 OR ("condition" <> 'OK' AND "note" IS NOT NULL AND length(trim("note")) > 0));
-- Goods go to a place or to the piggery, never both and never nowhere.
ALTER TABLE "goods_receipts" ADD CONSTRAINT "grn_one_destination" CHECK (("toPiggery" AND "locationId" IS NULL) OR (NOT "toPiggery" AND "locationId" IS NOT NULL));
-- A posted receipt always has its number and its date.
ALTER TABLE "goods_receipts" ADD CONSTRAINT "grn_posted_has_number" CHECK ("status" <> 'POSTED' OR ("number" IS NOT NULL AND "receivedAt" IS NOT NULL AND "businessDate" IS NOT NULL));
ALTER TABLE "vendor_return_lines" ADD CONSTRAINT "vendor_return_lines_qty_positive" CHECK ("qtyBase" > 0);
ALTER TABLE "vendor_returns" ADD CONSTRAINT "vendor_returns_submitted_has_number" CHECK ("status" = 'DRAFT' OR "number" IS NOT NULL);
ALTER TABLE "vendor_credit_notes" ADD CONSTRAINT "vendor_credit_notes_amounts" CHECK ("amount" > 0 AND "appliedAmount" >= 0 AND "appliedAmount" <= "amount");
