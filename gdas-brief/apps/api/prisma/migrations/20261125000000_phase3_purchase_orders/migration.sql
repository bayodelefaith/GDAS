-- CreateEnum
CREATE TYPE "PoStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED', 'SENT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');

-- CreateTable
CREATE TABLE "purchase_orders" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "vendorId" TEXT NOT NULL,
    "deliveryLocationId" TEXT,
    "deliverToPiggery" BOOLEAN NOT NULL DEFAULT false,
    "status" "PoStatus" NOT NULL DEFAULT 'DRAFT',
    "orderDate" DATE NOT NULL,
    "expectedDate" DATE,
    "promisedDate" DATE,
    "notes" TEXT,
    "subtotal" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(18,2) NOT NULL DEFAULT 0,
    "createdById" TEXT NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "sentById" TEXT,
    "sentAt" TIMESTAMP(3),
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,
    "splitFlagged" BOOLEAN NOT NULL DEFAULT false,
    "pdfFileId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_order_lines" (
    "id" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "lineNo" INTEGER NOT NULL,
    "productId" TEXT NOT NULL,
    "packId" TEXT NOT NULL,
    "qtyPacks" DECIMAL(18,3) NOT NULL,
    "unitPrice" DECIMAL(18,2),
    "lineTotal" DECIMAL(18,2),
    "qtyReceivedBase" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "note" TEXT,

    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "po_revisions" (
    "id" TEXT NOT NULL,
    "poId" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "changedById" TEXT NOT NULL,
    "changedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL,

    CONSTRAINT "po_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_number_key" ON "purchase_orders"("number");

-- CreateIndex
CREATE INDEX "purchase_orders_vendorId_orderDate_idx" ON "purchase_orders"("vendorId", "orderDate");

-- CreateIndex
CREATE INDEX "purchase_orders_status_idx" ON "purchase_orders"("status");

-- CreateIndex
CREATE INDEX "purchase_orders_deliveryLocationId_idx" ON "purchase_orders"("deliveryLocationId");

-- CreateIndex
CREATE INDEX "purchase_orders_createdById_idx" ON "purchase_orders"("createdById");

-- CreateIndex
CREATE INDEX "purchase_order_lines_productId_idx" ON "purchase_order_lines"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_order_lines_poId_lineNo_key" ON "purchase_order_lines"("poId", "lineNo");

-- CreateIndex
CREATE UNIQUE INDEX "po_revisions_poId_revision_key" ON "po_revisions"("poId", "revision");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_vendorId_fkey" FOREIGN KEY ("vendorId") REFERENCES "vendors"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_deliveryLocationId_fkey" FOREIGN KEY ("deliveryLocationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_packId_fkey" FOREIGN KEY ("packId") REFERENCES "product_packs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_revisions" ADD CONSTRAINT "po_revisions_poId_fkey" FOREIGN KEY ("poId") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Rules the database holds even if the code were wrong (docs/modules/purchasing §2).
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "po_lines_qty_positive" CHECK ("qtyPacks" > 0);
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "po_lines_price_positive" CHECK ("unitPrice" IS NULL OR "unitPrice" > 0);
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "po_lines_received_not_negative" CHECK ("qtyReceivedBase" >= 0);
ALTER TABLE "purchase_orders" ADD CONSTRAINT "po_totals_not_negative" CHECK ("subtotal" >= 0 AND "total" >= 0 AND "revision" >= 0);
-- Goods go to a place or to the piggery, never both.
ALTER TABLE "purchase_orders" ADD CONSTRAINT "po_one_destination" CHECK (NOT ("deliverToPiggery" AND "deliveryLocationId" IS NOT NULL));
-- A cancelled order always says why.
ALTER TABLE "purchase_orders" ADD CONSTRAINT "po_cancel_has_reason" CHECK ("status" <> 'CANCELLED' OR "cancelReason" IS NOT NULL);
