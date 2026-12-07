-- CreateEnum
CREATE TYPE "MoneyEntryKind" AS ENUM ('EXPENSE', 'INCOME', 'DIRECTOR_DEPOSIT', 'DIRECTOR_WITHDRAWAL');

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'OTHER_INCOME';

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'MONEY_ATTACHMENT';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SystemAccount" ADD VALUE 'EXPENSES_PAYABLE';
ALTER TYPE "SystemAccount" ADD VALUE 'BRANCH_TRANSFERS';

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "logoFileId" TEXT;

-- CreateTable
CREATE TABLE "director_branches" (
    "directorId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "director_branches_pkey" PRIMARY KEY ("directorId","branchId")
);

-- CreateTable
CREATE TABLE "money_entries" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "kind" "MoneyEntryKind" NOT NULL,
    "branchId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "directorId" TEXT,
    "contactId" TEXT,
    "title" VARCHAR(191) NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "paidAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "paymentStatus" "DocPaymentStatus" NOT NULL,
    "paymentMethodId" TEXT,
    "note" VARCHAR(1000),
    "journalEntryId" TEXT NOT NULL,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "money_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "money_entry_payments" (
    "id" TEXT NOT NULL,
    "moneyEntryId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "note" VARCHAR(1000),
    "status" "PaymentStatus" NOT NULL DEFAULT 'POSTED',
    "journalEntryId" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "money_entry_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "money_entry_attachments" (
    "id" TEXT NOT NULL,
    "moneyEntryId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "money_entry_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_transfers" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "fromBranchId" TEXT NOT NULL,
    "toBranchId" TEXT NOT NULL,
    "fromPaymentMethodId" TEXT NOT NULL,
    "toPaymentMethodId" TEXT NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "date" DATE NOT NULL,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "note" VARCHAR(1000),
    "fromEntryId" TEXT,
    "toEntryId" TEXT,
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "cancelledById" TEXT,
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "director_branches_branchId_idx" ON "director_branches"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "money_entries_number_key" ON "money_entries"("number");

-- CreateIndex
CREATE UNIQUE INDEX "money_entries_journalEntryId_key" ON "money_entries"("journalEntryId");

-- CreateIndex
CREATE INDEX "money_entries_kind_branchId_date_idx" ON "money_entries"("kind", "branchId", "date");

-- CreateIndex
CREATE INDEX "money_entries_accountId_date_idx" ON "money_entries"("accountId", "date");

-- CreateIndex
CREATE INDEX "money_entries_directorId_date_idx" ON "money_entries"("directorId", "date");

-- CreateIndex
CREATE INDEX "money_entries_contactId_branchId_paymentStatus_idx" ON "money_entries"("contactId", "branchId", "paymentStatus");

-- CreateIndex
CREATE INDEX "money_entries_paymentMethodId_idx" ON "money_entries"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "money_entry_payments_journalEntryId_key" ON "money_entry_payments"("journalEntryId");

-- CreateIndex
CREATE INDEX "money_entry_payments_moneyEntryId_idx" ON "money_entry_payments"("moneyEntryId");

-- CreateIndex
CREATE INDEX "money_entry_payments_paymentMethodId_idx" ON "money_entry_payments"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "money_entry_attachments_fileId_key" ON "money_entry_attachments"("fileId");

-- CreateIndex
CREATE INDEX "money_entry_attachments_moneyEntryId_createdAt_idx" ON "money_entry_attachments"("moneyEntryId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transfers_number_key" ON "cash_transfers"("number");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transfers_fromEntryId_key" ON "cash_transfers"("fromEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "cash_transfers_toEntryId_key" ON "cash_transfers"("toEntryId");

-- CreateIndex
CREATE INDEX "cash_transfers_fromBranchId_status_date_idx" ON "cash_transfers"("fromBranchId", "status", "date");

-- CreateIndex
CREATE INDEX "cash_transfers_toBranchId_status_date_idx" ON "cash_transfers"("toBranchId", "status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_logoFileId_key" ON "accounts"("logoFileId");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "director_branches" ADD CONSTRAINT "director_branches_directorId_fkey" FOREIGN KEY ("directorId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "director_branches" ADD CONSTRAINT "director_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_directorId_fkey" FOREIGN KEY ("directorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_payments" ADD CONSTRAINT "money_entry_payments_moneyEntryId_fkey" FOREIGN KEY ("moneyEntryId") REFERENCES "money_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_payments" ADD CONSTRAINT "money_entry_payments_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_payments" ADD CONSTRAINT "money_entry_payments_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_payments" ADD CONSTRAINT "money_entry_payments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_attachments" ADD CONSTRAINT "money_entry_attachments_moneyEntryId_fkey" FOREIGN KEY ("moneyEntryId") REFERENCES "money_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "money_entry_attachments" ADD CONSTRAINT "money_entry_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_fromBranchId_fkey" FOREIGN KEY ("fromBranchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_toBranchId_fkey" FOREIGN KEY ("toBranchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_fromPaymentMethodId_fkey" FOREIGN KEY ("fromPaymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_toPaymentMethodId_fkey" FOREIGN KEY ("toPaymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_fromEntryId_fkey" FOREIGN KEY ("fromEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_toEntryId_fkey" FOREIGN KEY ("toEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_cancelledById_fkey" FOREIGN KEY ("cancelledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Amounts are above 0; what is paid never exceeds the total.
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_amounts_check"
  CHECK ("amount" > 0 AND "paidAmount" >= 0 AND "paidAmount" <= "amount");
-- Deposits and withdrawals belong to a director, the others never do.
ALTER TABLE "money_entries" ADD CONSTRAINT "money_entries_director_check"
  CHECK (("kind" IN ('DIRECTOR_DEPOSIT', 'DIRECTOR_WITHDRAWAL')) = ("directorId" IS NOT NULL));
ALTER TABLE "money_entry_payments" ADD CONSTRAINT "money_entry_payments_amount_check"
  CHECK ("amount" > 0);
ALTER TABLE "cash_transfers" ADD CONSTRAINT "cash_transfers_check"
  CHECK ("amount" > 0 AND "fromBranchId" <> "toBranchId");
