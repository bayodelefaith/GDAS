-- docs/13 #14: a harvest allocation gets a business date of its own. Finance dates the internal transfer at cost by it,
-- so the farm's cost recovery falls in the same month as the produce reaching the store or supply.
ALTER TABLE "harvest_allocations" ADD COLUMN "date" DATE;

-- Existing rows: the business day (WAT) on which they were made.
UPDATE "harvest_allocations"
SET "date" = ("createdAt" AT TIME ZONE 'UTC' AT TIME ZONE 'Africa/Lagos')::date;

ALTER TABLE "harvest_allocations" ALTER COLUMN "date" SET NOT NULL;

CREATE INDEX "harvest_allocations_date_idx" ON "harvest_allocations"("date");
