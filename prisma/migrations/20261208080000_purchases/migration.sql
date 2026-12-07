-- CreateEnum
CREATE TYPE "DiscountType" AS ENUM ('FIXED', 'PERCENT');

-- CreateEnum
CREATE TYPE "PurchaseKind" AS ENUM ('NORMAL', 'UNRECORDED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'PURCHASE_BILL';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SerialEventType" ADD VALUE 'PURCHASE_UNDONE';
ALTER TYPE "SerialEventType" ADD VALUE 'PURCHASE_RETURN_UNDONE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockReason" ADD VALUE 'PURCHASE_UNDONE';
ALTER TYPE "StockReason" ADD VALUE 'PURCHASE_RETURN_UNDONE';

-- CreateTable
CREATE TABLE "purchases" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "kind" "PurchaseKind" NOT NULL DEFAULT 'NORMAL',
    "branchId" TEXT NOT NULL,
    "supplierId" TEXT,
    "supplierRef" VARCHAR(100),
    "boughtFrom" VARCHAR(191),
    "paymentMethodId" TEXT,
    "date" DATE NOT NULL,
    "subTotal" DECIMAL(15,4) NOT NULL,
    "discountType" "DiscountType",
    "discountValue" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "shippingCost" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL(15,4) NOT NULL,
    "paidAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "paymentStatus" "DocPaymentStatus" NOT NULL,
    "note" VARCHAR(1000),
    "billFileId" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_items" (
    "id" TEXT NOT NULL,
    "purchaseId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "serialUnitId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(15,4) NOT NULL,
    "landedCost" DECIMAL(15,4) NOT NULL,
    "returnedQty" INTEGER NOT NULL DEFAULT 0,
    "note" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_returns" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "branchId" TEXT NOT NULL,
    "supplierId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "subTotal" DECIMAL(15,4) NOT NULL,
    "discountType" "DiscountType",
    "discountValue" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "taxAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "shippingCost" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL(15,4) NOT NULL,
    "settledAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "paymentStatus" "DocPaymentStatus" NOT NULL,
    "note" VARCHAR(1000),
    "billFileId" TEXT,
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_items" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "purchaseItemId" TEXT,
    "variantId" TEXT NOT NULL,
    "serialUnitId" TEXT,
    "quantity" INTEGER NOT NULL,
    "unitPrice" DECIMAL(15,4) NOT NULL,
    "cost" DECIMAL(15,4) NOT NULL,
    "note" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "purchase_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "purchase_return_settlements" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "paymentMethodId" TEXT,
    "journalEntryId" TEXT,
    "purchaseId" TEXT,
    "note" VARCHAR(1000),
    "status" "PaymentStatus" NOT NULL DEFAULT 'POSTED',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "purchase_return_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "purchases_number_key" ON "purchases"("number");

-- CreateIndex
CREATE UNIQUE INDEX "purchases_billFileId_key" ON "purchases"("billFileId");

-- CreateIndex
CREATE UNIQUE INDEX "purchases_journalEntryId_key" ON "purchases"("journalEntryId");

-- CreateIndex
CREATE INDEX "purchases_branchId_kind_date_idx" ON "purchases"("branchId", "kind", "date");

-- CreateIndex
CREATE INDEX "purchases_supplierId_branchId_paymentStatus_idx" ON "purchases"("supplierId", "branchId", "paymentStatus");

-- CreateIndex
CREATE INDEX "purchases_paymentMethodId_idx" ON "purchases"("paymentMethodId");

-- CreateIndex
CREATE INDEX "purchase_items_purchaseId_sortOrder_idx" ON "purchase_items"("purchaseId", "sortOrder");

-- CreateIndex
CREATE INDEX "purchase_items_variantId_idx" ON "purchase_items"("variantId");

-- CreateIndex
CREATE INDEX "purchase_items_serialUnitId_idx" ON "purchase_items"("serialUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_number_key" ON "purchase_returns"("number");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_billFileId_key" ON "purchase_returns"("billFileId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_returns_journalEntryId_key" ON "purchase_returns"("journalEntryId");

-- CreateIndex
CREATE INDEX "purchase_returns_branchId_date_idx" ON "purchase_returns"("branchId", "date");

-- CreateIndex
CREATE INDEX "purchase_returns_supplierId_branchId_paymentStatus_idx" ON "purchase_returns"("supplierId", "branchId", "paymentStatus");

-- CreateIndex
CREATE INDEX "purchase_return_items_returnId_sortOrder_idx" ON "purchase_return_items"("returnId", "sortOrder");

-- CreateIndex
CREATE INDEX "purchase_return_items_purchaseItemId_idx" ON "purchase_return_items"("purchaseItemId");

-- CreateIndex
CREATE INDEX "purchase_return_items_variantId_idx" ON "purchase_return_items"("variantId");

-- CreateIndex
CREATE INDEX "purchase_return_items_serialUnitId_idx" ON "purchase_return_items"("serialUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_return_settlements_journalEntryId_key" ON "purchase_return_settlements"("journalEntryId");

-- CreateIndex
CREATE INDEX "purchase_return_settlements_returnId_idx" ON "purchase_return_settlements"("returnId");

-- CreateIndex
CREATE INDEX "purchase_return_settlements_purchaseId_idx" ON "purchase_return_settlements"("purchaseId");

-- CreateIndex
CREATE INDEX "purchase_return_settlements_paymentMethodId_idx" ON "purchase_return_settlements"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_billFileId_fkey" FOREIGN KEY ("billFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_items" ADD CONSTRAINT "purchase_items_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_billFileId_fkey" FOREIGN KEY ("billFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_returns" ADD CONSTRAINT "purchase_returns_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_purchaseItemId_fkey" FOREIGN KEY ("purchaseItemId") REFERENCES "purchase_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_items" ADD CONSTRAINT "purchase_return_items_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_settlements" ADD CONSTRAINT "purchase_return_settlements_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "purchase_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_settlements" ADD CONSTRAINT "purchase_return_settlements_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_settlements" ADD CONSTRAINT "purchase_return_settlements_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_settlements" ADD CONSTRAINT "purchase_return_settlements_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "purchases"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_return_settlements" ADD CONSTRAINT "purchase_return_settlements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Checks Prisma cannot express.
ALTER TABLE "purchases"
  ADD CONSTRAINT "purchases_amounts_check" CHECK ("grandTotal" >= 0 AND "paidAmount" >= 0 AND "paidAmount" <= "grandTotal"),
  ADD CONSTRAINT "purchases_kind_check" CHECK (
    ("kind" = 'NORMAL' AND "supplierId" IS NOT NULL AND "paymentMethodId" IS NULL)
    OR ("kind" = 'UNRECORDED' AND "supplierId" IS NULL AND "paymentMethodId" IS NOT NULL));
ALTER TABLE "purchase_items"
  ADD CONSTRAINT "purchase_items_quantity_check" CHECK ("quantity" > 0 AND "returnedQty" >= 0 AND "returnedQty" <= "quantity"),
  ADD CONSTRAINT "purchase_items_serial_check" CHECK ("serialUnitId" IS NULL OR "quantity" = 1);
ALTER TABLE "purchase_returns"
  ADD CONSTRAINT "purchase_returns_amounts_check" CHECK ("grandTotal" >= 0 AND "settledAmount" >= 0 AND "settledAmount" <= "grandTotal");
ALTER TABLE "purchase_return_items"
  ADD CONSTRAINT "purchase_return_items_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "purchase_return_settlements"
  ADD CONSTRAINT "purchase_return_settlements_kind_check" CHECK (
    "amount" > 0 AND ("paymentMethodId" IS NULL) <> ("purchaseId" IS NULL)
    AND ("paymentMethodId" IS NULL) = ("journalEntryId" IS NULL));
