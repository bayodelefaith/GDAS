-- D42: the Sales Manager role, and the places an approval request concerns (so a Sales Manager decides only for their stores).
ALTER TYPE "Role" ADD VALUE 'SALES_MANAGER';

ALTER TABLE "approval_requests" ADD COLUMN "locationId" TEXT;
ALTER TABLE "approval_requests" ADD COLUMN "toLocationId" TEXT;
CREATE INDEX "approval_requests_status_locationId_idx" ON "approval_requests"("status", "locationId");
