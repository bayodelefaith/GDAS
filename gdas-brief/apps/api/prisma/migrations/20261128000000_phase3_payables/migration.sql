-- CreateEnum
CREATE TYPE "VendorInvoiceStatus" AS ENUM ('UNPAID', 'PART_PAID', 'PAID', 'OVERDUE', 'CANCELLED', 'WRITTEN_OFF');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('MATCHED', 'PRICE_VARIANCE', 'QTY_VARIANCE', 'UNMATCHED');

-- CreateEnum
CREATE TYPE "VendorPaymentMethod" AS ENUM ('TRANSFER', 'CASH', 'CHEQUE', 'OTHER');

-- CreateTable
CREATE TABLE "vendor_invoices" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "invoiceNo" TEXT NOT NULL,
    "invoiceDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "vatAmount" DECIMAL(18,2),
    "whtAmount" DECIMAL(18,2),
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "writtenOffAmount" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "VendorInvoiceStatus" NOT NULL DEFAULT 'UNPAID',
    "matchStatus" "MatchStatus" NOT NULL DEFAULT 'UNMATCHED',
    "matchDetail" JSONB,
    "fileId" TEXT,
    "notes" TEXT,
    "enteredById" TEXT NOT NULL,
    "varianceAcknowledgedById" TEXT,
    "varianceAcknowledgedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "writeOffReason" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_invoice_lines" (
    "id" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "qtyPacks" DECIMAL(18,3) NOT NULL,
    "unitPrice" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "vendor_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_invoice_pos" (
    "invoiceId" TEXT NOT NULL,
    "poId" TEXT NOT NULL,

    CONSTRAINT "vendor_invoice_pos_pkey" PRIMARY KEY ("invoiceId","poId")
);

-- CreateTable
CREATE TABLE "vendor_invoice_grns" (
    "invoiceId" TEXT NOT NULL,
    "grnId" TEXT NOT NULL,

    CONSTRAINT "vendor_invoice_grns_pkey" PRIMARY KEY ("invoiceId","grnId")
);

-- CreateTable
CREATE TABLE "vendor_payments" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "paidAt" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" "VendorPaymentMethod" NOT NULL,
    "reference" TEXT,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "unallocated" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_payment_allocations" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_credit_allocations" (
    "id" TEXT NOT NULL,
    "creditNoteId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_credit_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "vendor_invoices_status_dueDate_idx" ON "vendor_invoices"("status", "dueDate");

-- CreateIndex
CREATE INDEX "vendor_invoices_vendorId_dueDate_idx" ON "vendor_invoices"("vendorId", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_invoices_vendorId_invoiceNo_key" ON "vendor_invoices"("vendorId", "invoiceNo");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_invoice_lines_invoiceId_lineNo_key" ON "vendor_invoice_lines"("invoiceId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_payments_number_key" ON "vendor_payments"("number");

-- CreateIndex
CREATE INDEX "vendor_payments_vendorId_paidAt_idx" ON "vendor_payments"("vendorId", "paidAt");

-- CreateIndex
CREATE INDEX "vendor_payment_allocations_invoiceId_idx" ON "vendor_payment_allocations"("invoiceId");

-- CreateIndex
CREATE INDEX "vendor_payment_allocations_paymentId_idx" ON "vendor_payment_allocations"("paymentId");

-- CreateIndex
CREATE INDEX "vendor_credit_allocations_invoiceId_idx" ON "vendor_credit_allocations"("invoiceId");

-- CreateIndex
CREATE INDEX "vendor_credit_allocations_creditNoteId_idx" ON "vendor_credit_allocations"("creditNoteId");

-- AddForeignKey
ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_lines" ADD CONSTRAINT "vendor_invoice_lines_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "vendor_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_lines" ADD CONSTRAINT "vendor_invoice_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_lines" ADD CONSTRAINT "vendor_invoice_lines_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_pos" ADD CONSTRAINT "vendor_invoice_pos_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "vendor_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_pos" ADD CONSTRAINT "vendor_invoice_pos_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_grns" ADD CONSTRAINT "vendor_invoice_grns_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "vendor_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_invoice_grns" ADD CONSTRAINT "vendor_invoice_grns_grnId_fkey" FOREIGN KEY ("grnId") REFERENCES "goods_receipts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payment_allocations" ADD CONSTRAINT "vendor_payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "vendor_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_payment_allocations" ADD CONSTRAINT "vendor_payment_allocations_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "vendor_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credit_allocations" ADD CONSTRAINT "vendor_credit_allocations_creditNoteId_fkey" FOREIGN KEY ("creditNoteId") REFERENCES "vendor_credit_notes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_credit_allocations" ADD CONSTRAINT "vendor_credit_allocations_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "vendor_invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules the database holds even if the code were wrong (docs/modules/purchasing §5).
ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_amounts" CHECK (
  "amount" > 0 AND "amountPaid" >= 0 AND "writtenOffAmount" >= 0
  AND "amountPaid" + "writtenOffAmount" <= "amount"
  AND ("vatAmount" IS NULL OR ("vatAmount" >= 0 AND "vatAmount" <= "amount"))
  AND ("whtAmount" IS NULL OR "whtAmount" >= 0)
);
ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_due_not_before_invoice" CHECK ("dueDate" >= "invoiceDate");
-- Cancelling and writing off always say why.
ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_cancel_has_reason" CHECK ("status" <> 'CANCELLED' OR "cancelReason" IS NOT NULL);
ALTER TABLE "vendor_invoices" ADD CONSTRAINT "vendor_invoices_writeoff_has_reason" CHECK ("status" <> 'WRITTEN_OFF' OR "writeOffReason" IS NOT NULL);
ALTER TABLE "vendor_invoice_lines" ADD CONSTRAINT "vendor_invoice_lines_positive" CHECK ("qtyPacks" > 0 AND "unitPrice" > 0);
ALTER TABLE "vendor_payments" ADD CONSTRAINT "vendor_payments_amounts" CHECK ("amount" > 0 AND "unallocated" >= 0 AND "unallocated" <= "amount");
ALTER TABLE "vendor_payment_allocations" ADD CONSTRAINT "vendor_payment_allocations_positive" CHECK ("amount" > 0);
ALTER TABLE "vendor_credit_allocations" ADD CONSTRAINT "vendor_credit_allocations_positive" CHECK ("amount" > 0);
