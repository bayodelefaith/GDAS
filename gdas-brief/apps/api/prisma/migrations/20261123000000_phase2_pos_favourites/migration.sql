-- CreateTable
CREATE TABLE "pos_favourites" (
    "id" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_favourites_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_favourites_locationId_position_idx" ON "pos_favourites"("locationId", "position");

-- CreateIndex
CREATE UNIQUE INDEX "pos_favourites_locationId_productId_key" ON "pos_favourites"("locationId", "productId");

-- AddForeignKey
ALTER TABLE "pos_favourites" ADD CONSTRAINT "pos_favourites_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_favourites" ADD CONSTRAINT "pos_favourites_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

