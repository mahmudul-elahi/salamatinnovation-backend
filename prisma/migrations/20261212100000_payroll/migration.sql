-- CreateEnum
CREATE TYPE "PayComponentKind" AS ENUM ('ALLOWANCE', 'DEDUCTION', 'STATUTORY');

-- CreateEnum
CREATE TYPE "PayBase" AS ENUM ('FIXED', 'PERCENT_BASIC', 'PERCENT_GROSS');

-- CreateEnum
CREATE TYPE "PayBasis" AS ENUM ('HOURLY', 'DAILY_LOG', 'NONE');

-- CreateEnum
CREATE TYPE "PayrunStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "PayslipItemType" AS ENUM ('BASIC', 'EARNING', 'DEDUCTION');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SystemAccount" ADD VALUE 'SALARIES';
ALTER TYPE "SystemAccount" ADD VALUE 'SALARIES_PAYABLE';

-- CreateTable
CREATE TABLE "pay_components" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "kind" "PayComponentKind" NOT NULL,
    "description" VARCHAR(500),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "base" "PayBase" NOT NULL DEFAULT 'FIXED',
    "amount" DECIMAL(15,4),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pay_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payruns" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "basis" "PayBasis" NOT NULL,
    "considerOvertime" BOOLEAN NOT NULL,
    "note" VARCHAR(1000),
    "status" "PayrunStatus" NOT NULL DEFAULT 'DRAFT',
    "skipped" JSONB NOT NULL DEFAULT '[]',
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payruns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" TEXT NOT NULL,
    "payrunId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "department" VARCHAR(255) NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "basicSalary" DECIMAL(15,4) NOT NULL,
    "netSalary" DECIMAL(15,4) NOT NULL,
    "work" JSONB NOT NULL,
    "sentAt" TIMESTAMP(3),
    "paymentId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_items" (
    "id" TEXT NOT NULL,
    "payslipId" TEXT NOT NULL,
    "componentId" TEXT,
    "type" "PayslipItemType" NOT NULL,
    "label" VARCHAR(150) NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "isManual" BOOLEAN NOT NULL DEFAULT false,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "payslip_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "salary_payments" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "note" VARCHAR(500),
    "journalEntryId" TEXT NOT NULL,
    "createdById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "salary_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pay_components_name_key" ON "pay_components"("name");

-- CreateIndex
CREATE INDEX "payruns_periodStart_idx" ON "payruns"("periodStart");

-- CreateIndex
CREATE INDEX "payslips_employeeId_periodStart_idx" ON "payslips"("employeeId", "periodStart");

-- CreateIndex
CREATE INDEX "payslips_branchId_idx" ON "payslips"("branchId");

-- CreateIndex
CREATE INDEX "payslips_paymentId_idx" ON "payslips"("paymentId");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_payrunId_employeeId_key" ON "payslips"("payrunId", "employeeId");

-- CreateIndex
CREATE INDEX "payslip_items_payslipId_idx" ON "payslip_items"("payslipId");

-- CreateIndex
CREATE INDEX "payslip_items_componentId_idx" ON "payslip_items"("componentId");

-- CreateIndex
CREATE UNIQUE INDEX "salary_payments_journalEntryId_key" ON "salary_payments"("journalEntryId");

-- CreateIndex
CREATE INDEX "salary_payments_branchId_date_idx" ON "salary_payments"("branchId", "date");

-- CreateIndex
CREATE INDEX "salary_payments_paymentMethodId_idx" ON "salary_payments"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "payruns" ADD CONSTRAINT "payruns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payruns" ADD CONSTRAINT "payruns_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_payrunId_fkey" FOREIGN KEY ("payrunId") REFERENCES "payruns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "salary_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_items" ADD CONSTRAINT "payslip_items_payslipId_fkey" FOREIGN KEY ("payslipId") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_items" ADD CONSTRAINT "payslip_items_componentId_fkey" FOREIGN KEY ("componentId") REFERENCES "pay_components"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Checks
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_value" CHECK (("amount" IS NULL OR "amount" >= 0) AND NOT ("kind" = 'ALLOWANCE' AND "base" = 'PERCENT_GROSS'));
ALTER TABLE "payruns" ADD CONSTRAINT "payruns_period" CHECK ("periodEnd" >= "periodStart");
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_amounts" CHECK ("basicSalary" >= 0 AND "netSalary" >= 0);
ALTER TABLE "payslip_items" ADD CONSTRAINT "payslip_items_amount" CHECK ("amount" >= 0);
ALTER TABLE "salary_payments" ADD CONSTRAINT "salary_payments_amount" CHECK ("amount" > 0);
