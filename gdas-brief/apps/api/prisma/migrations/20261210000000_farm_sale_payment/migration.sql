-- docs/13 #6: what the buyer paid at a farm sale, and how. Anything unpaid is raised as a FARM_SALE invoice.
ALTER TABLE "farm_sales" ADD COLUMN "amountPaid" DECIMAL(18,2);
ALTER TABLE "farm_sales" ADD COLUMN "paymentMethod" TEXT;
