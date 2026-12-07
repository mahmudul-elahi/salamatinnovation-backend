-- CreateEnum
CREATE TYPE "ReturnCondition" AS ENUM ('RESELLABLE', 'FAULTY');

-- CreateEnum
CREATE TYPE "WarrantyRequestStatus" AS ENUM ('PENDING', 'PROCESSING', 'RESOLVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'SERVICE_ATTACHMENT';

-- AlterEnum
ALTER TYPE "SerialEventType" ADD VALUE 'SALE_RETURN_UNDONE';

-- AlterEnum
ALTER TYPE "StockReason" ADD VALUE 'SALE_RETURN_UNDONE';

-- CreateTable
CREATE TABLE "warranty_policies" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(191) NOT NULL,
    "duration" VARCHAR(100) NOT NULL,
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_policies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warranty_requests" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "name" VARCHAR(191) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "productName" VARCHAR(255),
    "serial" VARCHAR(100),
    "message" TEXT NOT NULL,
    "adminNote" TEXT,
    "status" "WarrantyRequestStatus" NOT NULL DEFAULT 'PENDING',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warranty_attachments" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "warranty_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warranty_claims" (
    "id" TEXT NOT NULL,
    "serialUnitId" TEXT NOT NULL,
    "saleItemId" TEXT,
    "reason" TEXT NOT NULL,
    "warrantyUntil" DATE,
    "isWithinWarranty" BOOLEAN NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "adminNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "product_verifications" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(191) NOT NULL,
    "phone" VARCHAR(20) NOT NULL,
    "email" VARCHAR(191),
    "productId" TEXT,
    "barcode" VARCHAR(191),
    "shopName" VARCHAR(191),
    "address" VARCHAR(1000),
    "postcode" VARCHAR(20),
    "districtId" INTEGER,
    "areaId" INTEGER,
    "invoiceFileId" TEXT,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "adminNote" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_returns" (
    "id" TEXT NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "numberValue" INTEGER NOT NULL,
    "branchId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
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
    "journalEntryId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "deletedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_returns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_items" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "saleItemId" TEXT,
    "variantId" TEXT NOT NULL,
    "serialUnitId" TEXT,
    "quantity" INTEGER NOT NULL,
    "condition" "ReturnCondition" NOT NULL DEFAULT 'RESELLABLE',
    "lineTotal" DECIMAL(15,4) NOT NULL,
    "cost" DECIMAL(15,4) NOT NULL,
    "note" VARCHAR(500),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sale_return_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_return_settlements" (
    "id" TEXT NOT NULL,
    "returnId" TEXT NOT NULL,
    "number" VARCHAR(30),
    "date" DATE NOT NULL,
    "amount" DECIMAL(15,4) NOT NULL,
    "paymentMethodId" TEXT,
    "journalEntryId" TEXT,
    "saleId" TEXT,
    "note" VARCHAR(1000),
    "status" "PaymentStatus" NOT NULL DEFAULT 'POSTED',
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_return_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "warranty_policies_title_key" ON "warranty_policies"("title");

-- CreateIndex
CREATE UNIQUE INDEX "warranty_requests_number_key" ON "warranty_requests"("number");

-- CreateIndex
CREATE INDEX "warranty_requests_status_createdAt_idx" ON "warranty_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "warranty_requests_phone_idx" ON "warranty_requests"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "warranty_attachments_fileId_key" ON "warranty_attachments"("fileId");

-- CreateIndex
CREATE INDEX "warranty_attachments_requestId_idx" ON "warranty_attachments"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "warranty_claims_saleItemId_key" ON "warranty_claims"("saleItemId");

-- CreateIndex
CREATE INDEX "warranty_claims_serialUnitId_idx" ON "warranty_claims"("serialUnitId");

-- CreateIndex
CREATE INDEX "warranty_claims_status_createdAt_idx" ON "warranty_claims"("status", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "product_verifications_invoiceFileId_key" ON "product_verifications"("invoiceFileId");

-- CreateIndex
CREATE INDEX "product_verifications_status_createdAt_idx" ON "product_verifications"("status", "createdAt");

-- CreateIndex
CREATE INDEX "product_verifications_productId_idx" ON "product_verifications"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_returns_number_key" ON "sale_returns"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_returns_journalEntryId_key" ON "sale_returns"("journalEntryId");

-- CreateIndex
CREATE INDEX "sale_returns_branchId_date_idx" ON "sale_returns"("branchId", "date");

-- CreateIndex
CREATE INDEX "sale_returns_customerId_branchId_paymentStatus_idx" ON "sale_returns"("customerId", "branchId", "paymentStatus");

-- CreateIndex
CREATE INDEX "sale_return_items_returnId_sortOrder_idx" ON "sale_return_items"("returnId", "sortOrder");

-- CreateIndex
CREATE INDEX "sale_return_items_saleItemId_idx" ON "sale_return_items"("saleItemId");

-- CreateIndex
CREATE INDEX "sale_return_items_variantId_idx" ON "sale_return_items"("variantId");

-- CreateIndex
CREATE INDEX "sale_return_items_serialUnitId_idx" ON "sale_return_items"("serialUnitId");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_settlements_number_key" ON "sale_return_settlements"("number");

-- CreateIndex
CREATE UNIQUE INDEX "sale_return_settlements_journalEntryId_key" ON "sale_return_settlements"("journalEntryId");

-- CreateIndex
CREATE INDEX "sale_return_settlements_returnId_idx" ON "sale_return_settlements"("returnId");

-- CreateIndex
CREATE INDEX "sale_return_settlements_saleId_idx" ON "sale_return_settlements"("saleId");

-- CreateIndex
CREATE INDEX "sale_return_settlements_paymentMethodId_idx" ON "sale_return_settlements"("paymentMethodId");

-- AddForeignKey
ALTER TABLE "warranty_requests" ADD CONSTRAINT "warranty_requests_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_attachments" ADD CONSTRAINT "warranty_attachments_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "warranty_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_attachments" ADD CONSTRAINT "warranty_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "sale_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "warranty_claims" ADD CONSTRAINT "warranty_claims_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_verifications" ADD CONSTRAINT "product_verifications_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_verifications" ADD CONSTRAINT "product_verifications_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_verifications" ADD CONSTRAINT "product_verifications_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_verifications" ADD CONSTRAINT "product_verifications_invoiceFileId_fkey" FOREIGN KEY ("invoiceFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_verifications" ADD CONSTRAINT "product_verifications_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_deletedById_fkey" FOREIGN KEY ("deletedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "sale_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_saleItemId_fkey" FOREIGN KEY ("saleItemId") REFERENCES "sale_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_returnId_fkey" FOREIGN KEY ("returnId") REFERENCES "sale_returns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_journalEntryId_fkey" FOREIGN KEY ("journalEntryId") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Never settled for more than the total.
ALTER TABLE "sale_returns" ADD CONSTRAINT "sale_returns_settled" CHECK ("settledAmount" >= 0 AND "settledAmount" <= "grandTotal");
ALTER TABLE "sale_return_items" ADD CONSTRAINT "sale_return_items_amounts" CHECK ("quantity" > 0 AND "lineTotal" >= 0 AND "cost" >= 0 AND ("serialUnitId" IS NULL OR "quantity" = 1));
-- Refunded with a payment method, or taken off a sale.
ALTER TABLE "sale_return_settlements" ADD CONSTRAINT "sale_return_settlements_kind" CHECK ("amount" > 0 AND ("paymentMethodId" IS NULL) <> ("saleId" IS NULL) AND ("number" IS NULL) = ("paymentMethodId" IS NULL));
