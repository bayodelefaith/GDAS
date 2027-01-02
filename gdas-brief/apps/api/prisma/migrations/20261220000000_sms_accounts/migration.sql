-- The SMS companies GDAS has an account with (D45): set up by the Admin in Settings, not on the server.
-- CreateEnum
CREATE TYPE "SmsCompany" AS ENUM ('BULKSMS_NIGERIA', 'TERMII');

-- CreateTable
CREATE TABLE "sms_accounts" (
    "id" TEXT NOT NULL,
    "provider" "SmsCompany" NOT NULL,
    "senderId" TEXT NOT NULL,
    "apiKeyEnc" TEXT NOT NULL,
    "baseUrl" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT false,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sms_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sms_accounts_provider_key" ON "sms_accounts"("provider");

-- Texts go out through one company at a time.
CREATE UNIQUE INDEX "sms_accounts_one_active" ON "sms_accounts"("isActive") WHERE "isActive";
