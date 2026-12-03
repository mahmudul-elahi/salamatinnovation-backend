/*
  Warnings:

  - Added the required column `type` to the `contacts` table without a default value. This is not possible if the table is not empty.

*/
-- CreateEnum
CREATE TYPE "ContactType" AS ENUM ('ONLINE_CUSTOMER', 'OFFLINE_CUSTOMER', 'SUPPLIER');

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "type" "ContactType" NOT NULL;

-- CreateIndex
CREATE INDEX "contacts_type_deletedAt_idx" ON "contacts"("type", "deletedAt");
