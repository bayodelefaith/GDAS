-- docs/13 #16: the Admin can void a wrong pig sale, with a reason, before any payment on its invoice.
ALTER TYPE "PigSaleStatus" ADD VALUE 'VOIDED';
ALTER TABLE "pig_sales" ADD COLUMN "voidedAt" TIMESTAMP(3);
ALTER TABLE "pig_sales" ADD COLUMN "voidedById" TEXT;
ALTER TABLE "pig_sales" ADD COLUMN "voidReason" TEXT;
