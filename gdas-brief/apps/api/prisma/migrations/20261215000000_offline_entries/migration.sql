-- CreateEnum
CREATE TYPE "OfflineEntryStatus" AS ENUM ('SENDING', 'DONE', 'FAILED', 'DISCARDED');

-- CreateTable
CREATE TABLE "offline_entries" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userName" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "label" TEXT,
    "status" "OfflineEntryStatus" NOT NULL DEFAULT 'SENDING',
    "bodyHash" TEXT NOT NULL,
    "recordedAt" TIMESTAMP(3) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "lastTriedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "httpStatus" INTEGER,
    "response" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "requestId" TEXT,
    "discardedAt" TIMESTAMP(3),

    CONSTRAINT "offline_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "offline_entries_status_receivedAt_idx" ON "offline_entries"("status", "receivedAt");

-- CreateIndex
CREATE INDEX "offline_entries_userId_status_idx" ON "offline_entries"("userId", "status");
