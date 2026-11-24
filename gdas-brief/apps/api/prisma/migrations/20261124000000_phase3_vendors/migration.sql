-- CreateTable
CREATE TABLE "vendors" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contactPerson" TEXT,
    "phones" TEXT[],
    "emails" TEXT[],
    "address" TEXT,
    "categoryKinds" "CategoryKind"[],
    "paymentTermsDays" INTEGER NOT NULL DEFAULT 0,
    "paymentTermsText" TEXT,
    "bankName" TEXT,
    "bankAccountNoEnc" TEXT,
    "bankAccountName" TEXT,
    "taxId" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_products" (
    "id" TEXT NOT NULL,
    "vendorId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "leadTimeDays" INTEGER,
    "minOrderQty" DECIMAL(18,3),
    "isPreferred" BOOLEAN NOT NULL DEFAULT false,
    "rank" INTEGER NOT NULL DEFAULT 1,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vendor_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vendor_product_prices" (
    "id" TEXT NOT NULL,
    "vendorProductId" TEXT NOT NULL,
    "price" DECIMAL(18,2) NOT NULL,
    "effectiveFrom" DATE NOT NULL,
    "setById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vendor_product_prices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vendors_name_key" ON "vendors"("name");

-- CreateIndex
CREATE INDEX "vendor_products_productId_idx" ON "vendor_products"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_products_vendorId_productId_packId_key" ON "vendor_products"("vendorId", "productId", "packId");

-- CreateIndex
CREATE UNIQUE INDEX "vendor_product_prices_vendorProductId_effectiveFrom_key" ON "vendor_product_prices"("vendorProductId", "effectiveFrom");

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_preferredVendorId_fkey" FOREIGN KEY ("preferredVendorId") REFERENCES "vendors"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_products" ADD CONSTRAINT "vendor_products_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_products" ADD CONSTRAINT "vendor_products_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_products" ADD CONSTRAINT "vendor_products_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vendor_product_prices" ADD CONSTRAINT "vendor_product_prices_vendorProductId_fkey" FOREIGN KEY ("vendorProductId") REFERENCES "vendor_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Exactly one preferred purchase pack per product (docs/modules/purchasing §1). Prisma cannot express a partial index.
CREATE UNIQUE INDEX "vendor_products_one_preferred_per_product"
  ON "vendor_products" ("productId") WHERE "isPreferred" AND "isActive";

-- A vendor price is never zero or negative, and a minimum order is a positive number of packs.
ALTER TABLE "vendor_product_prices" ADD CONSTRAINT "vendor_product_prices_price_positive" CHECK ("price" > 0);
ALTER TABLE "vendor_products" ADD CONSTRAINT "vendor_products_min_order_positive" CHECK ("minOrderQty" IS NULL OR "minOrderQty" > 0);
ALTER TABLE "vendors" ADD CONSTRAINT "vendors_terms_not_negative" CHECK ("paymentTermsDays" >= 0);
