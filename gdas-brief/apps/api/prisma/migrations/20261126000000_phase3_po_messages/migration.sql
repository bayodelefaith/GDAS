-- AlterTable
ALTER TABLE "outbound_messages" ADD COLUMN     "ccAddresses" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "toMore" TEXT[] DEFAULT ARRAY[]::TEXT[];

