-- Employee profile photos (stored in object storage; the row keeps the key).
-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "photoKey" TEXT;

