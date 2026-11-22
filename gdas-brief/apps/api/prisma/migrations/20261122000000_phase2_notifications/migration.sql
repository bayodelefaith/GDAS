-- CreateTable
CREATE TABLE "thank_you_logs" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "businessDate" DATE NOT NULL,
    "messageId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "thank_you_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "thank_you_logs_customerId_businessDate_key" ON "thank_you_logs"("customerId", "businessDate");

-- CreateIndex
CREATE INDEX "outbound_messages_status_scheduledFor_idx" ON "outbound_messages"("status", "scheduledFor");

-- CreateIndex
CREATE INDEX "outbound_messages_customerId_idx" ON "outbound_messages"("customerId");

-- AddForeignKey
ALTER TABLE "thank_you_logs" ADD CONSTRAINT "thank_you_logs_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- A message that says it was sent carries when; attempts never go negative.
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_attempts_nonneg" CHECK ("attempts" >= 0);
ALTER TABLE "outbound_messages" ADD CONSTRAINT "outbound_messages_sent_has_time"
  CHECK ("status" NOT IN ('SENT', 'DELIVERED') OR "sentAt" IS NOT NULL);
