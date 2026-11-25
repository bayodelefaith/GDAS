-- The finished weekly summary is kept with its run, and the month-end pack gets a table of its own.
ALTER TABLE "weekly_summary_runs" ADD COLUMN "content" JSONB;

CREATE TABLE "month_end_packs" (
    "id" TEXT NOT NULL,
    "month" DATE NOT NULL,
    "content" JSONB NOT NULL,
    "xlsxFileId" TEXT,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generatedById" TEXT,
    "sentAt" TIMESTAMP(3),

    CONSTRAINT "month_end_packs_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "month_end_packs_month_key" ON "month_end_packs"("month");
