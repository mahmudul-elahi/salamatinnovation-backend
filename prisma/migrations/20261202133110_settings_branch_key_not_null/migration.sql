/*
  Warnings:

  - Made the column `branchId` on table `settings` required. This step will fail if there are existing NULL values in that column.

*/
-- AlterTable
ALTER TABLE "settings" ALTER COLUMN "branchId" SET NOT NULL,
ALTER COLUMN "branchId" SET DEFAULT '';
