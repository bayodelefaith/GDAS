-- CreateEnum
CREATE TYPE "PlotType" AS ENUM ('OPEN_FIELD', 'GREENHOUSE', 'GARDEN', 'NURSERY_AREA');

-- CreateEnum
CREATE TYPE "PlotStatus" AS ENUM ('ACTIVE', 'FALLOW', 'RETIRED');

-- CreateEnum
CREATE TYPE "CropCycleStatus" AS ENUM ('PLANNED', 'NURSERY', 'GROWING', 'HARVESTING', 'CLOSED', 'ABANDONED');

-- CreateEnum
CREATE TYPE "TreatmentKind" AS ENUM ('FOLIAR', 'FERTILIZER_PELLET', 'FUNGICIDE', 'INSECTICIDE', 'HERBICIDE', 'NEMATICIDE', 'GROWTH_BOOSTER', 'OTHER');

-- CreateEnum
CREATE TYPE "TreatmentStatus" AS ENUM ('PLANNED', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EquipmentStatus" AS ENUM ('ACTIVE', 'UNDER_REPAIR', 'RETIRED');

-- CreateEnum
CREATE TYPE "EquipmentLogKind" AS ENUM ('CLEANING', 'SERVICE', 'BREAKDOWN', 'REPAIR');

-- CreateEnum
CREATE TYPE "HarvestDestination" AS ENUM ('STORE', 'SUPPLY', 'DIRECT_SALE', 'WASTE');

-- CreateEnum
CREATE TYPE "FarmSaleStatus" AS ENUM ('RECORDED', 'PRICED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "FarmTaskType" AS ENUM ('SPRAY', 'FERTILIZE', 'TRANSPLANT', 'HARVEST', 'WEED', 'SERVICE', 'CLEAN', 'OTHER');

-- CreateEnum
CREATE TYPE "FarmTaskStatus" AS ENUM ('OPEN', 'DONE', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ExpenseStatus" AS ENUM ('SUBMITTED', 'QUERIED', 'CONFIRMED', 'PENDING_APPROVAL', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ExpenseSource" AS ENUM ('MANUAL', 'AUTO_STOCK', 'AUTO_PAYROLL', 'AUTO_PIGGERY_ISSUE', 'AUTO_REPAIR', 'RECURRING');

-- CreateEnum
CREATE TYPE "SupplySourceType" AS ENUM ('OWN_FARM', 'EXTERNAL');

-- CreateEnum
CREATE TYPE "SupplyStatus" AS ENUM ('ORDERED', 'SOURCED', 'DISPATCHED', 'DELIVERED', 'INVOICED', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SupplyDestination" AS ENUM ('EXTERNAL_BUYER', 'OWN_STORE');

-- CreateEnum
CREATE TYPE "SourcingPaymentStatus" AS ENUM ('UNPAID', 'PART_PAID', 'PAID', 'NOT_APPLICABLE');

-- CreateEnum
CREATE TYPE "AllocationBasis" AS ENUM ('WEIGHT', 'EQUAL', 'MANUAL');

-- CreateEnum
CREATE TYPE "SupplyWasteStage" AS ENUM ('PICKUP', 'TRANSIT', 'DELIVERY_REJECT', 'HOLDING');

-- CreateTable
CREATE TABLE "farms" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "locationId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" TEXT,
    "sizeHa" DECIMAL(18,3),
    "waterSource" TEXT,
    "managerUserId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "farms_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "plots" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT,
    "areaM2" DECIMAL(18,3) NOT NULL,
    "type" "PlotType" NOT NULL DEFAULT 'OPEN_FIELD',
    "beds" INTEGER,
    "status" "PlotStatus" NOT NULL DEFAULT 'ACTIVE',
    "allowMultipleCycles" BOOLEAN NOT NULL DEFAULT false,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "plots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "crop_cycles" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "plotId" TEXT NOT NULL,
    "cropId" TEXT NOT NULL,
    "varietyText" TEXT,
    "botanicalName" TEXT,
    "startDate" DATE NOT NULL,
    "expectedHarvestDate" DATE,
    "status" "CropCycleStatus" NOT NULL DEFAULT 'PLANNED',
    "closedAt" TIMESTAMP(3),
    "notes" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "crop_cycles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "soil_records" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "plotId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "observation" TEXT NOT NULL,
    "testResultFileIds" TEXT[],
    "operatorId" TEXT,
    "operatorName" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "soil_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "soil_applications" (
    "id" TEXT NOT NULL,
    "soilRecordId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "batchId" TEXT,
    "qtyBase" DECIMAL(18,3) NOT NULL,
    "method" TEXT,
    "equipment" TEXT,
    "stockMovementId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "soil_applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "nursery_batches" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "cropCycleId" TEXT,
    "cropId" TEXT NOT NULL,
    "varietyText" TEXT,
    "sowDate" DATE NOT NULL,
    "seedBatchId" TEXT,
    "seedProductId" TEXT,
    "seedQtyBase" DECIMAL(18,3),
    "stockMovementId" TEXT,
    "qtySown" INTEGER NOT NULL,
    "numberGerminated" INTEGER,
    "germinationPct" DECIMAL(7,4),
    "expectedTransplantDate" DATE,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "nursery_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transplanting" (
    "id" TEXT NOT NULL,
    "cropCycleId" TEXT NOT NULL,
    "nurseryBatchId" TEXT,
    "date" DATE NOT NULL,
    "noOfBeds" INTEGER,
    "bedSpacing" TEXT,
    "populationPerBed" INTEGER,
    "totalPopulation" INTEGER,
    "observations" TEXT,
    "photoFileIds" TEXT[],
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "transplanting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "treatments" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "cropCycleId" TEXT NOT NULL,
    "plotIds" TEXT[],
    "appliedAt" TIMESTAMP(3) NOT NULL,
    "kind" "TreatmentKind" NOT NULL,
    "productId" TEXT NOT NULL,
    "batchId" TEXT,
    "dosePerKnapsack" DECIMAL(18,3),
    "dosePerKnapsackUom" "Uom",
    "knapsacks" DECIMAL(18,3),
    "qtyUsedBase" DECIMAL(18,3) NOT NULL,
    "problemId" TEXT,
    "problemText" TEXT,
    "infestationSeverity" "ProblemSeverity",
    "operatorId" TEXT,
    "operatorName" TEXT,
    "consultationId" TEXT,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "notes" TEXT,
    "stockMovementId" TEXT,
    "isPlanned" BOOLEAN NOT NULL DEFAULT false,
    "plannedFor" TIMESTAMP(3),
    "status" "TreatmentStatus" NOT NULL DEFAULT 'DONE',
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "treatments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment" (
    "id" TEXT NOT NULL,
    "farmId" TEXT,
    "locationId" TEXT,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "serialNo" TEXT,
    "status" "EquipmentStatus" NOT NULL DEFAULT 'ACTIVE',
    "serviceIntervalDays" INTEGER,
    "lastServicedAt" DATE,
    "notes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "equipment_logs" (
    "id" TEXT NOT NULL,
    "equipmentId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "kind" "EquipmentLogKind" NOT NULL,
    "byName" TEXT,
    "byUserId" TEXT,
    "notes" TEXT,
    "expenseId" TEXT,
    "photoFileIds" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "equipment_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "harvests" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "cropCycleId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "marketableQty" DECIMAL(18,3) NOT NULL,
    "uom" "Uom" NOT NULL DEFAULT 'KG',
    "wasteQty" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "plantMortality" INTEGER,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "harvests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "harvest_allocations" (
    "id" TEXT NOT NULL,
    "harvestId" TEXT NOT NULL,
    "destination" "HarvestDestination" NOT NULL,
    "qty" DECIMAL(18,3) NOT NULL,
    "locationId" TEXT,
    "transferId" TEXT,
    "supplySourcingId" TEXT,
    "farmSaleId" TEXT,
    "unitCost" DECIMAL(18,4),
    "costPending" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "harvest_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "farm_sales" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "harvestId" TEXT,
    "date" DATE NOT NULL,
    "cropId" TEXT,
    "productId" TEXT,
    "qtySold" DECIMAL(18,3) NOT NULL,
    "uom" "Uom" NOT NULL DEFAULT 'KG',
    "customerId" TEXT,
    "buyerName" TEXT,
    "marketDestination" TEXT,
    "agentName" TEXT,
    "status" "FarmSaleStatus" NOT NULL DEFAULT 'RECORDED',
    "recordedById" TEXT NOT NULL,
    "unitPrice" DECIMAL(18,2),
    "total" DECIMAL(18,2),
    "agentFee" DECIMAL(18,2),
    "logisticsCost" DECIMAL(18,2),
    "net" DECIMAL(18,2),
    "pricedById" TEXT,
    "pricedAt" TIMESTAMP(3),
    "invoiceId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "farm_sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "farm_tasks" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "plotId" TEXT,
    "cropCycleId" TEXT,
    "equipmentId" TEXT,
    "title" TEXT NOT NULL,
    "type" "FarmTaskType" NOT NULL DEFAULT 'OTHER',
    "dueDate" DATE NOT NULL,
    "assignedToUserId" TEXT,
    "assignedToName" TEXT,
    "status" "FarmTaskStatus" NOT NULL DEFAULT 'OPEN',
    "completedAt" TIMESTAMP(3),
    "completedById" TEXT,
    "recurrence" JSONB,
    "sourceType" TEXT,
    "sourceId" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "farm_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "unitTypes" "UnitType"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "locationId" TEXT,
    "farmId" TEXT,
    "cropCycleId" TEXT,
    "plotId" TEXT,
    "date" DATE NOT NULL,
    "categoryId" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "amount" DECIMAL(18,2),
    "vendorId" TEXT,
    "receiptFileIds" TEXT[],
    "status" "ExpenseStatus" NOT NULL DEFAULT 'SUBMITTED',
    "source" "ExpenseSource" NOT NULL DEFAULT 'MANUAL',
    "sourceRefType" TEXT,
    "sourceRefId" TEXT,
    "submittedById" TEXT NOT NULL,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "queryNote" TEXT,
    "recurringRuleId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_sources" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "SupplySourceType" NOT NULL,
    "unitId" TEXT,
    "contactPerson" TEXT,
    "phone" TEXT,
    "location" TEXT,
    "bankName" TEXT,
    "bankAccountNoEnc" TEXT,
    "bankAccountName" TEXT,
    "produceSupplied" TEXT,
    "notes" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_orders" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "destinationType" "SupplyDestination" NOT NULL,
    "customerId" TEXT,
    "destinationLocationId" TEXT,
    "orderDate" DATE NOT NULL,
    "requiredDate" DATE,
    "deliveryAddress" TEXT,
    "instructions" TEXT,
    "status" "SupplyStatus" NOT NULL DEFAULT 'ORDERED',
    "createdById" TEXT NOT NULL,
    "cancelledReason" TEXT,
    "invoiceId" TEXT,
    "transferId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_order_lines" (
    "id" TEXT NOT NULL,
    "supplyOrderId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "qtyRequestedKg" DECIMAL(18,3) NOT NULL,
    "qtySourcedKg" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "qtyDispatchedKg" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "qtyDeliveredKg" DECIMAL(18,3),
    "qtyAcceptedKg" DECIMAL(18,3),
    "qtyRejectedKg" DECIMAL(18,3),
    "pricePerKg" DECIMAL(18,2),
    "lineTotal" DECIMAL(18,2),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_order_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_sourcings" (
    "id" TEXT NOT NULL,
    "supplyOrderLineId" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "harvestId" TEXT,
    "collectedAt" TIMESTAMP(3) NOT NULL,
    "qtyCollectedKg" DECIMAL(18,3) NOT NULL,
    "qtyWeighedKg" DECIMAL(18,3) NOT NULL,
    "grade" TEXT,
    "wasteAtPickupKg" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "purchasePricePerKg" DECIMAL(18,4),
    "totalPurchaseCost" DECIMAL(18,2),
    "paymentStatus" "SourcingPaymentStatus" NOT NULL DEFAULT 'UNPAID',
    "photoFileIds" TEXT[],
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_sourcings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_trips" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "tripDate" DATE NOT NULL,
    "vehicle" TEXT,
    "driverName" TEXT,
    "departedAt" TIMESTAMP(3),
    "arrivedAt" TIMESTAMP(3),
    "routeNote" TEXT,
    "distanceKm" DECIMAL(18,3),
    "cost" DECIMAL(18,2),
    "allocationBasis" "AllocationBasis" NOT NULL DEFAULT 'WEIGHT',
    "receiptFileIds" TEXT[],
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "delivery_trips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_orders" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "supplyOrderId" TEXT NOT NULL,
    "dispatchedKg" DECIMAL(18,3) NOT NULL DEFAULT 0,
    "allocatedCost" DECIMAL(18,2),

    CONSTRAINT "trip_orders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_waste" (
    "id" TEXT NOT NULL,
    "supplyOrderId" TEXT NOT NULL,
    "supplyOrderLineId" TEXT,
    "stage" "SupplyWasteStage" NOT NULL,
    "qtyKg" DECIMAL(18,3) NOT NULL,
    "reason" TEXT NOT NULL,
    "photoFileIds" TEXT[],
    "recordedById" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supply_waste_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "delivery_acceptances" (
    "id" TEXT NOT NULL,
    "supplyOrderId" TEXT NOT NULL,
    "deliveredAt" TIMESTAMP(3) NOT NULL,
    "receivedByName" TEXT NOT NULL,
    "receivedByPhone" TEXT,
    "signatureFileId" TEXT,
    "notes" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "delivery_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_payments" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "sourceId" TEXT NOT NULL,
    "paidAt" DATE NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "method" "VendorPaymentMethod" NOT NULL,
    "reference" TEXT,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_payment_allocations" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "sourcingId" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,

    CONSTRAINT "source_payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "farms_unitId_key" ON "farms"("unitId");

-- CreateIndex
CREATE UNIQUE INDEX "farms_locationId_key" ON "farms"("locationId");

-- CreateIndex
CREATE UNIQUE INDEX "plots_farmId_code_key" ON "plots"("farmId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "crop_cycles_number_key" ON "crop_cycles"("number");

-- CreateIndex
CREATE INDEX "crop_cycles_farmId_status_idx" ON "crop_cycles"("farmId", "status");

-- CreateIndex
CREATE INDEX "crop_cycles_plotId_status_idx" ON "crop_cycles"("plotId", "status");

-- CreateIndex
CREATE INDEX "soil_records_plotId_date_idx" ON "soil_records"("plotId", "date");

-- CreateIndex
CREATE INDEX "soil_applications_soilRecordId_idx" ON "soil_applications"("soilRecordId");

-- CreateIndex
CREATE INDEX "soil_applications_productId_idx" ON "soil_applications"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "nursery_batches_number_key" ON "nursery_batches"("number");

-- CreateIndex
CREATE INDEX "nursery_batches_farmId_sowDate_idx" ON "nursery_batches"("farmId", "sowDate");

-- CreateIndex
CREATE INDEX "transplanting_cropCycleId_idx" ON "transplanting"("cropCycleId");

-- CreateIndex
CREATE UNIQUE INDEX "treatments_number_key" ON "treatments"("number");

-- CreateIndex
CREATE INDEX "treatments_cropCycleId_status_idx" ON "treatments"("cropCycleId", "status");

-- CreateIndex
CREATE INDEX "treatments_productId_idx" ON "treatments"("productId");

-- CreateIndex
CREATE INDEX "equipment_logs_equipmentId_date_idx" ON "equipment_logs"("equipmentId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "harvests_number_key" ON "harvests"("number");

-- CreateIndex
CREATE INDEX "harvests_cropCycleId_date_idx" ON "harvests"("cropCycleId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "harvest_allocations_transferId_key" ON "harvest_allocations"("transferId");

-- CreateIndex
CREATE UNIQUE INDEX "harvest_allocations_supplySourcingId_key" ON "harvest_allocations"("supplySourcingId");

-- CreateIndex
CREATE UNIQUE INDEX "harvest_allocations_farmSaleId_key" ON "harvest_allocations"("farmSaleId");

-- CreateIndex
CREATE INDEX "harvest_allocations_harvestId_idx" ON "harvest_allocations"("harvestId");

-- CreateIndex
CREATE UNIQUE INDEX "farm_sales_number_key" ON "farm_sales"("number");

-- CreateIndex
CREATE INDEX "farm_sales_farmId_date_idx" ON "farm_sales"("farmId", "date");

-- CreateIndex
CREATE INDEX "farm_tasks_farmId_status_dueDate_idx" ON "farm_tasks"("farmId", "status", "dueDate");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_name_key" ON "expense_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_number_key" ON "expenses"("number");

-- CreateIndex
CREATE INDEX "expenses_unitId_date_idx" ON "expenses"("unitId", "date");

-- CreateIndex
CREATE INDEX "expenses_status_idx" ON "expenses"("status");

-- CreateIndex
CREATE INDEX "expenses_cropCycleId_idx" ON "expenses"("cropCycleId");

-- CreateIndex
CREATE UNIQUE INDEX "supply_sources_name_key" ON "supply_sources"("name");

-- CreateIndex
CREATE UNIQUE INDEX "supply_orders_number_key" ON "supply_orders"("number");

-- CreateIndex
CREATE UNIQUE INDEX "supply_orders_invoiceId_key" ON "supply_orders"("invoiceId");

-- CreateIndex
CREATE UNIQUE INDEX "supply_orders_transferId_key" ON "supply_orders"("transferId");

-- CreateIndex
CREATE INDEX "supply_orders_status_idx" ON "supply_orders"("status");

-- CreateIndex
CREATE INDEX "supply_orders_customerId_idx" ON "supply_orders"("customerId");

-- CreateIndex
CREATE INDEX "supply_order_lines_supplyOrderId_idx" ON "supply_order_lines"("supplyOrderId");

-- CreateIndex
CREATE INDEX "supply_sourcings_supplyOrderLineId_idx" ON "supply_sourcings"("supplyOrderLineId");

-- CreateIndex
CREATE INDEX "supply_sourcings_sourceId_idx" ON "supply_sourcings"("sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_trips_number_key" ON "delivery_trips"("number");

-- CreateIndex
CREATE UNIQUE INDEX "trip_orders_tripId_supplyOrderId_key" ON "trip_orders"("tripId", "supplyOrderId");

-- CreateIndex
CREATE INDEX "supply_waste_supplyOrderId_idx" ON "supply_waste"("supplyOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "delivery_acceptances_supplyOrderId_key" ON "delivery_acceptances"("supplyOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "source_payments_number_key" ON "source_payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "source_payment_allocations_paymentId_sourcingId_key" ON "source_payment_allocations"("paymentId", "sourcingId");

-- AddForeignKey
ALTER TABLE "farms" ADD CONSTRAINT "farms_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farms" ADD CONSTRAINT "farms_locationId_fkey" FOREIGN KEY ("locationId") REFERENCES "locations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "plots" ADD CONSTRAINT "plots_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_plotId_fkey" FOREIGN KEY ("plotId") REFERENCES "plots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_cropId_fkey" FOREIGN KEY ("cropId") REFERENCES "crops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "soil_records" ADD CONSTRAINT "soil_records_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "soil_records" ADD CONSTRAINT "soil_records_plotId_fkey" FOREIGN KEY ("plotId") REFERENCES "plots"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "soil_applications" ADD CONSTRAINT "soil_applications_soilRecordId_fkey" FOREIGN KEY ("soilRecordId") REFERENCES "soil_records"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "soil_applications" ADD CONSTRAINT "soil_applications_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nursery_batches" ADD CONSTRAINT "nursery_batches_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "nursery_batches" ADD CONSTRAINT "nursery_batches_cropCycleId_fkey" FOREIGN KEY ("cropCycleId") REFERENCES "crop_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transplanting" ADD CONSTRAINT "transplanting_cropCycleId_fkey" FOREIGN KEY ("cropCycleId") REFERENCES "crop_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transplanting" ADD CONSTRAINT "transplanting_nurseryBatchId_fkey" FOREIGN KEY ("nurseryBatchId") REFERENCES "nursery_batches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_cropCycleId_fkey" FOREIGN KEY ("cropCycleId") REFERENCES "crop_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment" ADD CONSTRAINT "equipment_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "equipment_logs" ADD CONSTRAINT "equipment_logs_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harvests" ADD CONSTRAINT "harvests_cropCycleId_fkey" FOREIGN KEY ("cropCycleId") REFERENCES "crop_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "harvest_allocations" ADD CONSTRAINT "harvest_allocations_harvestId_fkey" FOREIGN KEY ("harvestId") REFERENCES "harvests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farm_sales" ADD CONSTRAINT "farm_sales_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farm_sales" ADD CONSTRAINT "farm_sales_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farm_tasks" ADD CONSTRAINT "farm_tasks_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farm_tasks" ADD CONSTRAINT "farm_tasks_cropCycleId_fkey" FOREIGN KEY ("cropCycleId") REFERENCES "crop_cycles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "farm_tasks" ADD CONSTRAINT "farm_tasks_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "expense_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_orders" ADD CONSTRAINT "supply_orders_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_order_lines" ADD CONSTRAINT "supply_order_lines_supplyOrderId_fkey" FOREIGN KEY ("supplyOrderId") REFERENCES "supply_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_order_lines" ADD CONSTRAINT "supply_order_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_sourcings" ADD CONSTRAINT "supply_sourcings_supplyOrderLineId_fkey" FOREIGN KEY ("supplyOrderLineId") REFERENCES "supply_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_sourcings" ADD CONSTRAINT "supply_sourcings_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "supply_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_orders" ADD CONSTRAINT "trip_orders_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "delivery_trips"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_orders" ADD CONSTRAINT "trip_orders_supplyOrderId_fkey" FOREIGN KEY ("supplyOrderId") REFERENCES "supply_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_waste" ADD CONSTRAINT "supply_waste_supplyOrderId_fkey" FOREIGN KEY ("supplyOrderId") REFERENCES "supply_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_waste" ADD CONSTRAINT "supply_waste_supplyOrderLineId_fkey" FOREIGN KEY ("supplyOrderLineId") REFERENCES "supply_order_lines"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "delivery_acceptances" ADD CONSTRAINT "delivery_acceptances_supplyOrderId_fkey" FOREIGN KEY ("supplyOrderId") REFERENCES "supply_orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_payments" ADD CONSTRAINT "source_payments_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "supply_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_payment_allocations" ADD CONSTRAINT "source_payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "source_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_payment_allocations" ADD CONSTRAINT "source_payment_allocations_sourcingId_fkey" FOREIGN KEY ("sourcingId") REFERENCES "supply_sourcings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ------------------------------------------------------------------------------------------------------------------
-- Rules the database holds even if the code were wrong (docs/modules/farms.md, docs/modules/supply.md, docs/05 §14, §16, §19).

-- ---------------------------------------------------------------- farms
ALTER TABLE "farms" ADD CONSTRAINT "farms_size" CHECK ("sizeHa" IS NULL OR "sizeHa" > 0);
ALTER TABLE "plots" ADD CONSTRAINT "plots_size" CHECK ("areaM2" > 0 AND ("beds" IS NULL OR "beds" >= 1));

-- A cycle cannot be expected to finish before it starts, and a finished one says when it was closed.
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_dates" CHECK ("expectedHarvestDate" IS NULL OR "expectedHarvestDate" >= "startDate");
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_closed" CHECK (
  ("status" IN ('CLOSED', 'ABANDONED')) = ("closedAt" IS NOT NULL)
);
ALTER TABLE "crop_cycles" ADD CONSTRAINT "crop_cycles_version" CHECK ("version" >= 1);

ALTER TABLE "soil_applications" ADD CONSTRAINT "soil_applications_qty" CHECK ("qtyBase" > 0);

-- Nursery: what was sown is above zero, germination cannot exceed it, the percentage is a real percentage, and the seed used
-- names both the product and the quantity.
ALTER TABLE "nursery_batches" ADD CONSTRAINT "nursery_batches_counts" CHECK (
  "qtySown" > 0
  AND ("numberGerminated" IS NULL OR ("numberGerminated" >= 0 AND "numberGerminated" <= "qtySown"))
  AND ("germinationPct" IS NULL OR ("germinationPct" >= 0 AND "germinationPct" <= 100))
  AND (("numberGerminated" IS NULL) = ("germinationPct" IS NULL))
);
ALTER TABLE "nursery_batches" ADD CONSTRAINT "nursery_batches_seed" CHECK (
  (("seedProductId" IS NULL) = ("seedQtyBase" IS NULL)) AND ("seedQtyBase" IS NULL OR "seedQtyBase" > 0)
);

-- Transplanting: counts are above zero and the total is beds times population per bed whenever both are known.
ALTER TABLE "transplanting" ADD CONSTRAINT "transplanting_counts" CHECK (
  ("noOfBeds" IS NULL OR "noOfBeds" >= 1)
  AND ("populationPerBed" IS NULL OR "populationPerBed" >= 1)
  AND ("totalPopulation" IS NULL OR "totalPopulation" >= 1)
  AND ("noOfBeds" IS NULL OR "populationPerBed" IS NULL OR "totalPopulation" = "noOfBeds" * "populationPerBed")
);

-- Treatments: a planned one has a date to do it; a done one used something; a dose has its unit; amounts are not negative.
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_state" CHECK (
  ("status" <> 'PLANNED' OR ("isPlanned" AND "plannedFor" IS NOT NULL))
  AND ("status" <> 'DONE' OR "qtyUsedBase" > 0)
);
ALTER TABLE "treatments" ADD CONSTRAINT "treatments_amounts" CHECK (
  "qtyUsedBase" >= 0
  AND (("dosePerKnapsack" IS NULL) = ("dosePerKnapsackUom" IS NULL))
  AND ("dosePerKnapsack" IS NULL OR "dosePerKnapsack" > 0)
  AND ("knapsacks" IS NULL OR "knapsacks" > 0)
  AND cardinality("plotIds") >= 1
);

ALTER TABLE "equipment" ADD CONSTRAINT "equipment_interval" CHECK ("serviceIntervalDays" IS NULL OR "serviceIntervalDays" > 0);

-- Harvest: something was harvested or wasted, and nothing is negative.
ALTER TABLE "harvests" ADD CONSTRAINT "harvests_qty" CHECK (
  "marketableQty" >= 0 AND "wasteQty" >= 0 AND ("marketableQty" + "wasteQty") > 0 AND ("plantMortality" IS NULL OR "plantMortality" >= 0)
);
-- Allocation: a positive quantity; a store allocation names the store; a cost is not negative.
ALTER TABLE "harvest_allocations" ADD CONSTRAINT "harvest_allocations_rules" CHECK (
  "qty" > 0
  AND ("destination" <> 'STORE' OR "locationId" IS NOT NULL)
  AND ("unitCost" IS NULL OR "unitCost" >= 0)
);

-- Farm sale: a buyer, a quantity; a priced one carries its price and who set it; the manager's record carries none.
ALTER TABLE "farm_sales" ADD CONSTRAINT "farm_sales_rules" CHECK (
  "qtySold" > 0
  AND ("customerId" IS NOT NULL OR "buyerName" IS NOT NULL)
  AND ("status" <> 'PRICED' OR ("unitPrice" IS NOT NULL AND "total" IS NOT NULL AND "pricedById" IS NOT NULL AND "pricedAt" IS NOT NULL))
  AND ("status" <> 'RECORDED' OR ("unitPrice" IS NULL AND "total" IS NULL AND "invoiceId" IS NULL))
  AND ("unitPrice" IS NULL OR "unitPrice" >= 0)
  AND ("agentFee" IS NULL OR "agentFee" >= 0)
  AND ("logisticsCost" IS NULL OR "logisticsCost" >= 0)
);

ALTER TABLE "farm_tasks" ADD CONSTRAINT "farm_tasks_done" CHECK (("status" = 'DONE') = ("completedAt" IS NOT NULL));

-- ---------------------------------------------------------------- expenses
-- An expense reported by a manager has no amount until an Admin or Operations Manager confirms it. A confirmed or approved one
-- has an amount above zero and says who did it; a queried one says what the question is; an automatic one is born approved.
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount" CHECK (
  ("amount" IS NULL OR "amount" > 0)
  AND ("status" NOT IN ('CONFIRMED', 'PENDING_APPROVAL', 'APPROVED') OR "amount" IS NOT NULL)
  AND ("status" <> 'SUBMITTED' OR "amount" IS NULL)
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_people" CHECK (
  ("status" <> 'APPROVED' OR ("approvedById" IS NOT NULL AND "approvedAt" IS NOT NULL))
  AND ("status" NOT IN ('CONFIRMED', 'PENDING_APPROVAL') OR ("confirmedById" IS NOT NULL AND "confirmedAt" IS NOT NULL))
  AND ("status" <> 'QUERIED' OR ("queryNote" IS NOT NULL AND length(trim("queryNote")) > 0))
  AND ("source" = 'MANUAL' OR "status" = 'APPROVED')
);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_version" CHECK ("version" >= 1);

-- ---------------------------------------------------------------- supply
-- An order to an external buyer names the buyer and may be invoiced; an order to our own store names the store, has no buyer,
-- no invoice, and may have a transfer; a cancelled one says why.
ALTER TABLE "supply_orders" ADD CONSTRAINT "supply_orders_destination" CHECK (
  ("destinationType" = 'EXTERNAL_BUYER' AND "customerId" IS NOT NULL AND "destinationLocationId" IS NULL AND "transferId" IS NULL)
  OR ("destinationType" = 'OWN_STORE' AND "destinationLocationId" IS NOT NULL AND "customerId" IS NULL AND "invoiceId" IS NULL)
);
ALTER TABLE "supply_orders" ADD CONSTRAINT "supply_orders_cancelled" CHECK (
  "status" <> 'CANCELLED' OR ("cancelledReason" IS NOT NULL AND length(trim("cancelledReason")) > 0)
);
ALTER TABLE "supply_orders" ADD CONSTRAINT "supply_orders_version" CHECK ("version" >= 1);

-- Kilograms: nothing negative; what was accepted is what was delivered less what was rejected.
ALTER TABLE "supply_order_lines" ADD CONSTRAINT "supply_order_lines_qty" CHECK (
  "qtyRequestedKg" > 0 AND "qtySourcedKg" >= 0 AND "qtyDispatchedKg" >= 0
  AND ("qtyDeliveredKg" IS NULL OR "qtyDeliveredKg" >= 0)
  AND ("qtyAcceptedKg" IS NULL OR "qtyAcceptedKg" >= 0)
  AND ("qtyRejectedKg" IS NULL OR "qtyRejectedKg" >= 0)
  AND ("qtyDeliveredKg" IS NULL OR "qtyAcceptedKg" IS NULL OR "qtyRejectedKg" IS NULL OR "qtyAcceptedKg" = "qtyDeliveredKg" - "qtyRejectedKg")
  AND ("pricePerKg" IS NULL OR "pricePerKg" >= 0)
);
-- Sourcing: what was sorted out at pickup is part of what was collected.
ALTER TABLE "supply_sourcings" ADD CONSTRAINT "supply_sourcings_qty" CHECK (
  "qtyCollectedKg" > 0 AND "qtyWeighedKg" >= 0 AND "wasteAtPickupKg" >= 0 AND "wasteAtPickupKg" <= "qtyCollectedKg"
  AND ("purchasePricePerKg" IS NULL OR "purchasePricePerKg" >= 0)
  AND ("totalPurchaseCost" IS NULL OR "totalPurchaseCost" >= 0)
);
ALTER TABLE "delivery_trips" ADD CONSTRAINT "delivery_trips_amounts" CHECK (
  ("cost" IS NULL OR "cost" >= 0) AND ("distanceKm" IS NULL OR "distanceKm" >= 0)
);
ALTER TABLE "trip_orders" ADD CONSTRAINT "trip_orders_amounts" CHECK (
  "dispatchedKg" >= 0 AND ("allocatedCost" IS NULL OR "allocatedCost" >= 0)
);
ALTER TABLE "supply_waste" ADD CONSTRAINT "supply_waste_qty" CHECK ("qtyKg" > 0);
ALTER TABLE "source_payments" ADD CONSTRAINT "source_payments_amount" CHECK ("amount" > 0);
ALTER TABLE "source_payment_allocations" ADD CONSTRAINT "source_payment_allocations_amount" CHECK ("amount" > 0);
