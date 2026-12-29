-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "OrderConfirmationOptionType" ADD VALUE 'ORDER_MEDIA';
ALTER TYPE "OrderConfirmationOptionType" ADD VALUE 'CHANNEL';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "deletedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "employee_addresses" ADD COLUMN     "thana" TEXT;

-- AlterTable
ALTER TABLE "employee_job_history" ADD COLUMN     "remarks" VARCHAR(1000);

-- AlterTable
ALTER TABLE "gift_rules" ADD COLUMN     "endDate" DATE,
ADD COLUMN     "startDate" DATE;

