-- CreateEnum
CREATE TYPE "CustomerType" AS ENUM ('FARMER', 'TRADER', 'INSTITUTION', 'HOTEL_RESTAURANT', 'RETAIL', 'OTHER');

-- CreateEnum
CREATE TYPE "CreditStatus" AS ENUM ('CASH_ONLY', 'APPROVED', 'PAUSED');

-- CreateEnum
CREATE TYPE "InvoiceSource" AS ENUM ('STORE_CREDIT_SALE', 'SUPPLY', 'FARM_SALE', 'PIGGERY_SALE');

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('DRAFT', 'ISSUED', 'PART_PAID', 'PAID', 'OVERDUE', 'CANCELLED', 'WRITTEN_OFF');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'TRANSFER', 'CARD', 'CREDIT');

-- CreateTable
CREATE TABLE "customers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "email" TEXT,
    "address" TEXT,
    "farmLocation" TEXT,
    "type" "CustomerType" NOT NULL DEFAULT 'FARMER',
    "isSupplyBuyer" BOOLEAN NOT NULL DEFAULT false,
    "creditStatus" "CreditStatus" NOT NULL DEFAULT 'CASH_ONLY',
    "creditLimit" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "creditApprovedById" TEXT,
    "creditApprovedAt" TIMESTAMP(3),
    "pausedAt" TIMESTAMP(3),
    "pausedReason" TEXT,
    "consentSms" BOOLEAN NOT NULL DEFAULT false,
    "consentEmail" BOOLEAN NOT NULL DEFAULT false,
    "consentCapturedAt" TIMESTAMP(3),
    "consentCapturedById" TEXT,
    "optedOutSmsAt" TIMESTAMP(3),
    "optedOutEmailAt" TIMESTAMP(3),
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "mergedIntoId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoices" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "source" "InvoiceSource" NOT NULL,
    "customerId" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "locationId" TEXT,
    "saleId" TEXT,
    "supplyOrderId" TEXT,
    "farmSaleId" TEXT,
    "pigSaleId" TEXT,
    "issueDate" DATE NOT NULL,
    "dueDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "amountPaid" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "sentAt" TIMESTAMP(3),
    "sentById" TEXT,
    "cancelledReason" TEXT,
    "writtenOffById" TEXT,
    "writtenOffAt" TIMESTAMP(3),
    "writtenOffReason" TEXT,
    "pdfFileId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_payments" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "businessDate" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" TEXT,
    "locationId" TEXT,
    "shiftId" TEXT,
    "recordedById" TEXT NOT NULL,
    "unallocated" DECIMAL(18,2) NOT NULL,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "credit_exceptions" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "saleId" TEXT,
    "amountOverLimit" DECIMAL(18,2) NOT NULL,
    "approvalRequestId" TEXT NOT NULL,
    "approvedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "credit_exceptions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "customers_phone_key" ON "customers"("phone");

-- CreateIndex
CREATE INDEX "customers_name_idx" ON "customers"("name");

-- CreateIndex
CREATE INDEX "customers_creditStatus_idx" ON "customers"("creditStatus");

-- CreateIndex
CREATE INDEX "customers_isActive_idx" ON "customers"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_number_key" ON "invoices"("number");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_saleId_key" ON "invoices"("saleId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_supplyOrderId_key" ON "invoices"("supplyOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_farmSaleId_key" ON "invoices"("farmSaleId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_pigSaleId_key" ON "invoices"("pigSaleId");

-- CreateIndex
CREATE INDEX "invoices_customerId_status_idx" ON "invoices"("customerId", "status");

-- CreateIndex
CREATE INDEX "invoices_dueDate_idx" ON "invoices"("dueDate");

-- CreateIndex
CREATE INDEX "invoices_unitId_idx" ON "invoices"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "customer_payments_number_key" ON "customer_payments"("number");

-- CreateIndex
CREATE INDEX "customer_payments_customerId_idx" ON "customer_payments"("customerId");

-- CreateIndex
CREATE INDEX "customer_payments_businessDate_idx" ON "customer_payments"("businessDate");

-- CreateIndex
CREATE INDEX "customer_payments_locationId_businessDate_idx" ON "customer_payments"("locationId", "businessDate");

-- CreateIndex
CREATE INDEX "payment_allocations_invoiceId_idx" ON "payment_allocations"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_paymentId_invoiceId_key" ON "payment_allocations"("paymentId", "invoiceId");

-- CreateIndex
CREATE INDEX "credit_exceptions_customerId_idx" ON "credit_exceptions"("customerId");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "customer_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "invoices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "credit_exceptions" ADD CONSTRAINT "credit_exceptions_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Money sanity checks (docs/04 §14): non-negative amounts, and an invoice can never be paid more than it is for.
ALTER TABLE "customers" ADD CONSTRAINT "customers_credit_limit_nonneg" CHECK ("creditLimit" >= 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_paid_within_amount" CHECK ("amountPaid" >= 0 AND "amountPaid" <= "amount");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_due_not_before_issue" CHECK ("dueDate" >= "issueDate");
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "customer_payments" ADD CONSTRAINT "customer_payments_unallocated_within_amount" CHECK ("unallocated" >= 0 AND "unallocated" <= "amount");
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "credit_exceptions" ADD CONSTRAINT "credit_exceptions_amount_positive" CHECK ("amountOverLimit" > 0);
-- A cash-only customer carries no limit; only APPROVED or PAUSED customers have one.
ALTER TABLE "customers" ADD CONSTRAINT "customers_cash_only_has_no_limit" CHECK ("creditStatus" <> 'CASH_ONLY' OR "creditLimit" = 0);
