-- CreateEnum
CREATE TYPE "DayClosingStatus" AS ENUM ('OPEN', 'SUBMITTED', 'LOCKED');

-- CreateEnum
CREATE TYPE "BankRecordType" AS ENUM ('DEPOSIT', 'WITHDRAWAL', 'TRANSFER');

-- CreateTable
CREATE TABLE "day_closings" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "status" "DayClosingStatus" NOT NULL,
    "cashNotes" JSONB,
    "note" VARCHAR(1000),
    "preparedById" TEXT,
    "preparedAt" TIMESTAMP(3) NOT NULL,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "day_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "day_closing_counts" (
    "closingId" TEXT NOT NULL,
    "paymentMethodId" TEXT NOT NULL,
    "expected" DECIMAL(15,4) NOT NULL,
    "counted" DECIMAL(15,4),

    CONSTRAINT "day_closing_counts_pkey" PRIMARY KEY ("closingId","paymentMethodId")
);

-- CreateTable
CREATE TABLE "bank_records" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "type" "BankRecordType" NOT NULL,
    "bankMethodId" TEXT NOT NULL,
    "otherMethodId" TEXT NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "reference" VARCHAR(40),
    "note" VARCHAR(1000),
    "journalEntryId" TEXT NOT NULL,
    "reconciledAt" TIMESTAMP(3),
    "reconciledById" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_records_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "day_closings_branchId_status_date_idx" ON "day_closings"("branchId", "status", "date");

-- CreateIndex
CREATE UNIQUE INDEX "day_closings_branchId_date_key" ON "day_closings"("branchId", "date");

-- CreateIndex
CREATE INDEX "day_closing_counts_paymentMethodId_idx" ON "day_closing_counts"("paymentMethodId");

-- CreateIndex
CREATE UNIQUE INDEX "bank_records_journalEntryId_key" ON "bank_records"("journalEntryId");

-- CreateIndex
CREATE INDEX "bank_records_branchId_date_idx" ON "bank_records"("branchId", "date");

-- CreateIndex
CREATE INDEX "bank_records_bankMethodId_date_idx" ON "bank_records"("bankMethodId", "date");

-- CreateIndex
CREATE INDEX "bank_records_otherMethodId_idx" ON "bank_records"("otherMethodId");

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_preparedById_fkey" FOREIGN KEY ("preparedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closings" ADD CONSTRAINT "day_closings_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closing_counts" ADD CONSTRAINT "day_closing_counts_closingId_fkey" FOREIGN KEY ("closingId") REFERENCES "day_closings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "day_closing_counts" ADD CONSTRAINT "day_closing_counts_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_bankMethodId_fkey" FOREIGN KEY ("bankMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_otherMethodId_fkey" FOREIGN KEY ("otherMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_reconciledById_fkey" FOREIGN KEY ("reconciledById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "day_closing_counts" ADD CONSTRAINT "day_closing_counts_counted" CHECK ("counted" >= 0);
ALTER TABLE "bank_records" ADD CONSTRAINT "bank_records_amount" CHECK ("amount" > 0 AND "bankMethodId" <> "otherMethodId");
