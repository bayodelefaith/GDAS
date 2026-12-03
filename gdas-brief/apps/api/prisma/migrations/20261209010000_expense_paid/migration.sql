-- docs/13 #11: an approved expense can be marked paid (date and method), so the cash position counts the money that left.
ALTER TABLE "expenses" ADD COLUMN "paidAt" DATE;
ALTER TABLE "expenses" ADD COLUMN "paidMethod" TEXT;
ALTER TABLE "expenses" ADD COLUMN "paidReference" TEXT;
ALTER TABLE "expenses" ADD COLUMN "paidById" TEXT;
ALTER TABLE "expenses" ADD COLUMN "paidRecordedAt" TIMESTAMP(3);

CREATE INDEX "expenses_paidAt_idx" ON "expenses"("paidAt");
