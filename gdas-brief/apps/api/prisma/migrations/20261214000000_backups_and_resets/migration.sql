-- CreateEnum
CREATE TYPE "BackupKind" AS ENUM ('MANUAL', 'NIGHTLY', 'BEFORE_RESET', 'BEFORE_RESTORE');

-- CreateEnum
CREATE TYPE "BackupStatus" AS ENUM ('PENDING', 'RUNNING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "SystemOperationKind" AS ENUM ('RESET_ALL', 'RESTORE');

-- CreateEnum
CREATE TYPE "SystemOperationStatus" AS ENUM ('SCHEDULED', 'CANCELLED', 'RUNNING', 'DONE', 'FAILED');

-- CreateTable
CREATE TABLE "backup_points" (
    "id" TEXT NOT NULL,
    "kind" "BackupKind" NOT NULL,
    "label" TEXT,
    "status" "BackupStatus" NOT NULL DEFAULT 'PENDING',
    "storageKey" TEXT,
    "sizeBytes" INTEGER,
    "tableCount" INTEGER,
    "rowCount" INTEGER,
    "schemaVersion" TEXT,
    "error" TEXT,
    "createdById" TEXT,
    "createdByName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "startedAt" TIMESTAMP(3),
    "readyAt" TIMESTAMP(3),

    CONSTRAINT "backup_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "system_operations" (
    "id" TEXT NOT NULL,
    "kind" "SystemOperationKind" NOT NULL,
    "status" "SystemOperationStatus" NOT NULL DEFAULT 'SCHEDULED',
    "reason" TEXT NOT NULL,
    "runAt" TIMESTAMP(3) NOT NULL,
    "backupPointId" TEXT,
    "safetyBackupId" TEXT,
    "requestedById" TEXT NOT NULL,
    "requestedByName" TEXT NOT NULL,
    "cancelledById" TEXT,
    "cancelledByName" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "result" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "system_operations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "backup_points_status_createdAt_idx" ON "backup_points"("status", "createdAt");

-- CreateIndex
CREATE INDEX "backup_points_kind_createdAt_idx" ON "backup_points"("kind", "createdAt");

-- CreateIndex
CREATE INDEX "system_operations_status_runAt_idx" ON "system_operations"("status", "runAt");

-- AddForeignKey
ALTER TABLE "system_operations" ADD CONSTRAINT "system_operations_backupPointId_fkey" FOREIGN KEY ("backupPointId") REFERENCES "backup_points"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "system_operations" ADD CONSTRAINT "system_operations_safetyBackupId_fkey" FOREIGN KEY ("safetyBackupId") REFERENCES "backup_points"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Only one reset or restore may be waiting or running at a time.
CREATE UNIQUE INDEX "system_operations_one_open_key" ON "system_operations" ((true))
  WHERE "status" IN ('SCHEDULED', 'RUNNING');

-- A reason is required and a restore names what it restores.
ALTER TABLE "system_operations" ADD CONSTRAINT "system_operations_reason_present" CHECK (length(btrim("reason")) >= 5);
ALTER TABLE "system_operations" ADD CONSTRAINT "system_operations_restore_has_point" CHECK ("kind" <> 'RESTORE' OR "backupPointId" IS NOT NULL OR "status" <> 'SCHEDULED');
