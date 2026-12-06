-- CreateEnum
CREATE TYPE "AccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "SystemAccount" AS ENUM ('PAYMENT_METHODS', 'RECEIVABLES', 'SUPPLIER_ADVANCES', 'INVENTORY', 'PAYABLES', 'CUSTOMER_ADVANCES', 'DIRECTORS', 'OPENING_BALANCES', 'SALES', 'SALES_RETURNS', 'OTHER_INCOME', 'COST_OF_GOODS_SOLD', 'EXPENSES');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('PAYMENT', 'ADVANCE');

-- CreateEnum
CREATE TYPE "PaymentDirection" AS ENUM ('IN', 'OUT');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('POSTED', 'VOIDED');

-- CreateEnum
CREATE TYPE "DocPaymentStatus" AS ENUM ('DUE', 'PARTIALLY_PAID', 'PAID');

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'JOURNAL_ENTRY';

-- CreateTable
CREATE TABLE "accounts" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "type" "AccountType" NOT NULL,
    "systemKey" "SystemAccount",
    "isGroup" BOOLEAN NOT NULL DEFAULT false,
    "parentId" TEXT,
    "paymentMethodId" TEXT,
    "directorId" TEXT,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "seq" BIGSERIAL NOT NULL,
    "branchId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "sourceType" VARCHAR(40) NOT NULL,
    "sourceId" TEXT,
    "reference" VARCHAR(40),
    "memo" VARCHAR(1000),
    "reversalOfId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" TEXT NOT NULL,
    "entryId" TEXT NOT NULL,
    "accountId" TEXT NOT NULL,
    "contactId" TEXT,
    "paymentMethodId" TEXT,
    "branchId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "debit" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "credit" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "kind" "PaymentKind" NOT NULL,
    "direction" "PaymentDirection" NOT NULL,
    "branchId" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "paymentMethodId" TEXT,
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "advanceUsed" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "advanceCreated" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "note" VARCHAR(1000),
    "status" "PaymentStatus" NOT NULL DEFAULT 'POSTED',
    "journalEntryId" TEXT NOT NULL,
    "createdById" TEXT,
    "voidEntryId" TEXT,
    "voidedById" TEXT,
    "voidedAt" TIMESTAMP(3),
    "voidReason" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocations" (
    "id" TEXT NOT NULL,
    "paymentId" TEXT NOT NULL,
    "documentType" VARCHAR(40) NOT NULL,
    "documentId" TEXT NOT NULL,
    "documentNumber" VARCHAR(40) NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "payment_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "accounts_code_key" ON "accounts"("code");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_systemKey_key" ON "accounts"("systemKey");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_paymentMethodId_key" ON "accounts"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "accounts_directorId_key" ON "accounts"("directorId");

-- CreateIndex
CREATE INDEX "accounts_parentId_idx" ON "accounts"("parentId");

-- CreateIndex
CREATE INDEX "accounts_type_idx" ON "accounts"("type");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_number_key" ON "journal_entries"("number");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_seq_key" ON "journal_entries"("seq");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reversalOfId_key" ON "journal_entries"("reversalOfId");

-- CreateIndex
CREATE INDEX "journal_entries_branchId_date_idx" ON "journal_entries"("branchId", "date");

-- CreateIndex
CREATE INDEX "journal_entries_sourceType_sourceId_idx" ON "journal_entries"("sourceType", "sourceId");

-- CreateIndex
CREATE INDEX "journal_entries_date_seq_idx" ON "journal_entries"("date", "seq");

-- CreateIndex
CREATE INDEX "journal_lines_entryId_idx" ON "journal_lines"("entryId");

-- CreateIndex
CREATE INDEX "journal_lines_accountId_branchId_date_idx" ON "journal_lines"("accountId", "branchId", "date");

-- CreateIndex
CREATE INDEX "journal_lines_contactId_accountId_branchId_date_idx" ON "journal_lines"("contactId", "accountId", "branchId", "date");

-- CreateIndex
CREATE INDEX "journal_lines_paymentMethodId_branchId_date_idx" ON "journal_lines"("paymentMethodId", "branchId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "payments_number_key" ON "payments"("number");

-- CreateIndex
CREATE UNIQUE INDEX "payments_journalEntryId_key" ON "payments"("journalEntryId");

-- CreateIndex
CREATE UNIQUE INDEX "payments_voidEntryId_key" ON "payments"("voidEntryId");

-- CreateIndex
CREATE INDEX "payments_branchId_date_idx" ON "payments"("branchId", "date");

-- CreateIndex
CREATE INDEX "payments_contactId_branchId_date_idx" ON "payments"("contactId", "branchId", "date");

-- CreateIndex
CREATE INDEX "payments_paymentMethodId_date_idx" ON "payments"("paymentMethodId", "date");

-- CreateIndex
CREATE INDEX "payments_direction_status_date_idx" ON "payments"("direction", "status", "date");

-- CreateIndex
CREATE INDEX "payment_allocations_documentType_documentId_idx" ON "payment_allocations"("documentType", "documentId");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocations_paymentId_documentType_documentId_key" ON "payment_allocations"("paymentId", "documentType", "documentId");

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_directorId_fkey" FOREIGN KEY ("directorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversalOfId_fkey" FOREIGN KEY ("reversalOfId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entryId_fkey" FOREIGN KEY ("entryId") REFERENCES "journal_entries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_voidEntryId_fkey" FOREIGN KEY ("voidEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_voidedById_fkey" FOREIGN KEY ("voidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A line is a debit or a credit, never both, never negative, never zero.
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_one_side_check"
  CHECK ("debit" >= 0 AND "credit" >= 0 AND ("debit" = 0) <> ("credit" = 0));

-- Payment amounts are never negative.
ALTER TABLE "payments" ADD CONSTRAINT "payments_amounts_check"
  CHECK ("amount" >= 0 AND "advanceUsed" >= 0 AND "advanceCreated" >= 0);

ALTER TABLE "payment_allocations" ADD CONSTRAINT "payment_allocations_amount_check"
  CHECK ("amount" > 0);
