-- CreateEnum
CREATE TYPE "SaleItemKind" AS ENUM ('STOCK', 'BACKORDER', 'GIFT', 'TRADE_IN');

-- AlterEnum
ALTER TYPE "PurchaseKind" ADD VALUE 'EXCHANGE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "SerialEventType" ADD VALUE 'SALE_UNDONE';
ALTER TYPE "SerialEventType" ADD VALUE 'TRADED_IN';
ALTER TYPE "SerialEventType" ADD VALUE 'TRADE_IN_UNDONE';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "StockReason" ADD VALUE 'SALE_UNDONE';
ALTER TYPE "StockReason" ADD VALUE 'TRADE_IN';
ALTER TYPE "StockReason" ADD VALUE 'TRADE_IN_UNDONE';

-- AlterTable
ALTER TABLE "purchases" ADD COLUMN     "saleId" TEXT;

-- CreateTable
CREATE TABLE "sales" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "sellerId" TEXT,
    "date" DATE NOT NULL,
    "subTotal" DECIMAL(15,4) NOT NULL,
    "discountTotal" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "careTotal" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "taxPercent" DECIMAL(5,2),
    "taxAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "shippingCost" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "extraChargeName" VARCHAR(191),
    "extraCharge" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "tradeInTotal" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "grandTotal" DECIMAL(15,4) NOT NULL,
    "paidAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "paymentStatus" "DocPaymentStatus" NOT NULL,
    "costTotal" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "recipientName" VARCHAR(191),
    "recipientPhone" VARCHAR(30),
    "address" VARCHAR(1000),
    "note" VARCHAR(1000),
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_items" (
    "id" TEXT NOT NULL,
    "saleId" TEXT NOT NULL,
    "kind" "SaleItemKind" NOT NULL,
    "variantId" TEXT NOT NULL,
    "serial" VARCHAR(100),
    "serialUnitId" TEXT,
    "pendingSerial" VARCHAR(100),
    "quantity" INTEGER NOT NULL,
    "mrp" DECIMAL(15,4),
    "unitPrice" DECIMAL(15,4) NOT NULL,
    "discountType" "DiscountType",
    "discountValue" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "discountAmount" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "lineTotal" DECIMAL(15,4) NOT NULL,
    "carePlanId" TEXT,
    "carePlanName" VARCHAR(255),
    "careCharge" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "cost" DECIMAL(15,4),
    "costEntryId" TEXT,
    "returnedQty" INTEGER NOT NULL DEFAULT 0,
    "warrantyUntil" DATE,
    "note" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "sales_number_key" ON "sales"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sales_journalEntryId_key" ON "sales"("journalEntryId");

-- CreateIndex
CREATE INDEX "sales_branchId_date_idx" ON "sales"("branchId", "date");

-- CreateIndex
CREATE INDEX "sales_customerId_branchId_paymentStatus_idx" ON "sales"("customerId", "branchId", "paymentStatus");

-- CreateIndex
CREATE INDEX "sales_sellerId_date_idx" ON "sales"("sellerId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "sale_items_pendingSerial_key" ON "sale_items"("pendingSerial");

-- CreateIndex
CREATE UNIQUE INDEX "sale_items_costEntryId_key" ON "sale_items"("costEntryId");

-- CreateIndex
CREATE INDEX "sale_items_saleId_sortOrder_idx" ON "sale_items"("saleId", "sortOrder");

-- CreateIndex
CREATE INDEX "sale_items_variantId_idx" ON "sale_items"("variantId");

-- CreateIndex
CREATE INDEX "sale_items_serialUnitId_idx" ON "sale_items"("serialUnitId");

-- CreateIndex
CREATE INDEX "sale_items_serial_idx" ON "sale_items"("serial");

-- CreateIndex
CREATE INDEX "purchases_saleId_idx" ON "purchases"("saleId");

-- AddForeignKey
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_sellerId_fkey" FOREIGN KEY ("sellerId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_carePlanId_fkey" FOREIGN KEY ("carePlanId") REFERENCES "care_plans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_costEntryId_fkey" FOREIGN KEY ("costEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Rules Prisma cannot express. Kinds are compared as text: an enum value
-- added in this migration cannot be used in it yet.
ALTER TABLE "purchases" DROP CONSTRAINT "purchases_kind_check";
ALTER TABLE "purchases" ADD CONSTRAINT "purchases_kind_check" CHECK (
  ("kind"::text = 'NORMAL' AND "supplierId" IS NOT NULL AND "paymentMethodId" IS NULL AND "saleId" IS NULL)
  OR ("kind"::text = 'UNRECORDED' AND "supplierId" IS NULL AND "paymentMethodId" IS NOT NULL AND "saleId" IS NULL)
  OR ("kind"::text = 'EXCHANGE' AND "supplierId" IS NOT NULL AND "paymentMethodId" IS NULL AND "saleId" IS NOT NULL));
CREATE UNIQUE INDEX "purchases_standing_exchange_key" ON "purchases" ("saleId") WHERE "deletedAt" IS NULL;
ALTER TABLE "sales" ADD CONSTRAINT "sales_amounts_check" CHECK (
  "paidAmount" >= 0 AND "paidAmount" <= ABS("grandTotal"));
ALTER TABLE "sale_items"
  ADD CONSTRAINT "sale_items_quantity_check" CHECK ("quantity" > 0 AND "returnedQty" >= 0 AND "returnedQty" <= "quantity"),
  ADD CONSTRAINT "sale_items_serial_check" CHECK ("serial" IS NULL OR "quantity" = 1),
  ADD CONSTRAINT "sale_items_pending_check" CHECK ("pendingSerial" IS NULL OR ("kind" = 'BACKORDER' AND "serialUnitId" IS NULL));
