-- "Download everything" (D46): one Zip of all the records and files, made for the Admin and deleted a day later.
-- CreateTable
CREATE TABLE "system_exports" (
    "id" TEXT NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT,
    "sizeBytes" BIGINT,
    "rowCount" INTEGER,
    "fileCount" INTEGER,
    "missingFiles" INTEGER,
    "error" TEXT,
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3),

    CONSTRAINT "system_exports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "system_exports_status_createdAt_idx" ON "system_exports"("status", "createdAt");

-- One at a time: a second request while one is being made is refused.
CREATE UNIQUE INDEX "system_exports_one_open" ON "system_exports"((1)) WHERE "status" IN ('PENDING', 'RUNNING');
