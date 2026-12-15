-- D40: water pumped onto a farm.
CREATE TYPE "PumpRateUnit" AS ENUM ('L_PER_MIN', 'L_PER_HOUR', 'M3_PER_HOUR');

CREATE TABLE "water_pumping" (
    "id" TEXT NOT NULL,
    "farmId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "minutes" INTEGER NOT NULL,
    "rate" DECIMAL(18,3) NOT NULL,
    "rateUnit" "PumpRateUnit" NOT NULL,
    "volumeLitres" DECIMAL(18,3) NOT NULL,
    "equipmentId" TEXT,
    "source" TEXT,
    "notes" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,
    "voidReason" TEXT,

    CONSTRAINT "water_pumping_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "water_pumping_farmId_date_idx" ON "water_pumping"("farmId", "date");

ALTER TABLE "water_pumping" ADD CONSTRAINT "water_pumping_farmId_fkey" FOREIGN KEY ("farmId") REFERENCES "farms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "water_pumping" ADD CONSTRAINT "water_pumping_equipmentId_fkey" FOREIGN KEY ("equipmentId") REFERENCES "equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;
