-- CreateEnum
CREATE TYPE "ShiftStatus" AS ENUM ('OPEN', 'PENDING_VARIANCE', 'CLOSED', 'APPROVED');

-- CreateEnum
CREATE TYPE "SaleStatus" AS ENUM ('HELD', 'COMPLETED', 'VOIDED');

-- CreateTable
CREATE TABLE "shifts" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "businessDate" DATE NOT NULL,
    "openingFloat" DECIMAL(18,2) NOT NULL,
    "closedAt" TIMESTAMP(3),
    "countedCash" DECIMAL(18,2),
    "expectedCash" DECIMAL(18,2),
    "variance" DECIMAL(18,2),
    "status" "ShiftStatus" NOT NULL DEFAULT 'OPEN',
    "approvedById" TEXT,
    "varianceNote" TEXT,
    "forceClosedById" TEXT,
    "lockedAt" TIMESTAMP(3),
    "summary" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_days" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "closedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedById" TEXT,
    "summary" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "store_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales" (
    "id" TEXT NOT NULL,
    "number" TEXT,
    "locationId" TEXT NOT NULL,
    "shiftId" TEXT NOT NULL,
    "customerId" TEXT,
    "cashierId" TEXT NOT NULL,
    "status" "SaleStatus" NOT NULL DEFAULT 'HELD',
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountTotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "paidNow" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "creditAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "changeGiven" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "billDiscount" JSONB,
    "prescriptionId" TEXT,
    "heldLabel" TEXT,
    "completedAt" TIMESTAMP(3),
    "businessDate" DATE,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,
    "receiptEmailedAt" TIMESTAMP(3),
    "receiptPdfFileId" TEXT,
    "idempotencyKey" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_lines" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "packId" TEXT,
    "packName" TEXT,
    "qty" DECIMAL(18,3) NOT NULL,
    "qtyBase" DECIMAL(18,3) NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,
    "discountKind" TEXT,
    "discountValue" DECIMAL(18,2),
    "discountAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "discountApprovalId" TEXT,
    "lineTotal" DECIMAL(18,2) NOT NULL,
    "belowCost" BOOLEAN NOT NULL DEFAULT false,
    "unitCost" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "lineCost" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "prescriptionLineId" TEXT,

    CONSTRAINT "sale_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_line_batches" (
    "id" TEXT NOT NULL,
    "saleLineId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    "qtyBase" DECIMAL(18,3) NOT NULL,

    CONSTRAINT "sale_line_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_payments" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "reference" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shifts_locationId_businessDate_idx" ON "shifts"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "shifts_userId_status_idx" ON "shifts"("userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "store_days_locationId_businessDate_key" ON "store_days"("locationId", "businessDate");

-- CreateIndex
CREATE UNIQUE INDEX "sales_number_key" ON "sales"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_idempotencyKey_key" ON "sales"("idempotencyKey");

-- CreateIndex
CREATE INDEX "sales_locationId_businessDate_idx" ON "sales"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "sales_customerId_idx" ON "sales"("customerId");

-- CreateIndex
CREATE INDEX "sales_status_idx" ON "sales"("status");

-- CreateIndex
CREATE INDEX "sales_shiftId_idx" ON "sales"("shiftId");

-- CreateIndex
CREATE INDEX "sales_cashierId_status_idx" ON "sales"("cashierId", "status");

-- CreateIndex
CREATE INDEX "sale_lines_productId_idx" ON "sale_lines"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_lines_saleId_lineNo_key" ON "sale_lines"("saleId", "lineNo");

-- CreateIndex
CREATE INDEX "sale_line_batches_saleLineId_idx" ON "sale_line_batches"("saleLineId");

-- CreateIndex
CREATE INDEX "sale_line_batches_batchId_idx" ON "sale_line_batches"("batchId");

-- CreateIndex
CREATE INDEX "sale_payments_saleId_idx" ON "sale_payments"("saleId");

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_days" ADD CONSTRAINT "store_days_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_shiftId_fkey" FOREIGN KEY ("shiftId") REFERENCES "shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_line_batches" ADD CONSTRAINT "sale_line_batches_saleLineId_fkey" FOREIGN KEY ("saleLineId") REFERENCES "sale_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_line_batches" ADD CONSTRAINT "sale_line_batches_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- One open (or awaiting-approval) shift per person per store. Two taps at once cannot open two shifts.
CREATE UNIQUE INDEX "shifts_one_open_per_user_location"
  ON "shifts"("userId", "locationId")
  WHERE "status" IN ('OPEN', 'PENDING_VARIANCE');

-- Money and quantity sanity (docs/04 §14).
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_opening_float_nonneg" CHECK ("openingFloat" >= 0);
ALTER TABLE "sales" ADD CONSTRAINT "sales_amounts_nonneg"
  CHECK ("subtotal" >= 0 AND "discountTotal" >= 0 AND "total" >= 0 AND "paidNow" >= 0 AND "creditAmount" >= 0 AND "changeGiven" >= 0);
-- A completed sale always has its receipt number, date and a payment split that adds up to the total.
ALTER TABLE "sales" ADD CONSTRAINT "sales_completed_is_whole"
  CHECK ("status" <> 'COMPLETED' OR ("number" IS NOT NULL AND "completedAt" IS NOT NULL AND "businessDate" IS NOT NULL AND "paidNow" + "creditAmount" = "total" AND "total" > 0));
ALTER TABLE "sales" ADD CONSTRAINT "sales_discount_within_subtotal" CHECK ("discountTotal" <= "subtotal");
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_qty_positive" CHECK ("qty" > 0 AND "qtyBase" > 0);
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_amounts_nonneg" CHECK ("unitPrice" >= 0 AND "discountAmount" >= 0 AND "lineTotal" >= 0 AND "unitCost" >= 0 AND "lineCost" >= 0);
ALTER TABLE "sale_line_batches" ADD CONSTRAINT "sale_line_batches_qty_positive" CHECK ("qtyBase" > 0);
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_amount_positive" CHECK ("amount" > 0);
