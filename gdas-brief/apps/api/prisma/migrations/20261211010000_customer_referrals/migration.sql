-- docs/13 C3: when a product is out here, the attendant can send the customer to another store or farm, optionally
-- asking that place to keep the quantity for them for a while.
CREATE TYPE "ReferralStatus" AS ENUM ('OPEN', 'COLLECTED', 'CANCELLED');

CREATE TABLE "customer_referrals" (
    "id" TEXT NOT NULL,
    "fromLocationId" TEXT NOT NULL,
    "toLocationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qty" DECIMAL(18,3),
    "customerId" TEXT,
    "customerName" TEXT,
    "saleId" TEXT,
    "consultationId" TEXT,
    "holdUntil" TIMESTAMP(3),
    "status" "ReferralStatus" NOT NULL DEFAULT 'OPEN',
    "note" TEXT,
    "createdById" TEXT NOT NULL,
    "closedById" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "customer_referrals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "customer_referrals_toLocationId_status_idx" ON "customer_referrals"("toLocationId", "status");
CREATE INDEX "customer_referrals_fromLocationId_idx" ON "customer_referrals"("fromLocationId");
CREATE INDEX "customer_referrals_productId_idx" ON "customer_referrals"("productId");
CREATE INDEX "customer_referrals_createdAt_idx" ON "customer_referrals"("createdAt");
