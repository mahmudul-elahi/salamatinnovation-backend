-- CreateEnum
CREATE TYPE "PaymentMethodType" AS ENUM ('CASH', 'BANK', 'MOBILE_WALLET', 'CARD', 'GATEWAY', 'OTHER');

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('SALE', 'SALE_RETURN', 'SALE_RETURN_REFUND', 'PURCHASE', 'PURCHASE_RETURN', 'UNRECORDED_PURCHASE', 'CUSTOMER_PAYMENT', 'SUPPLIER_PAYMENT', 'CUSTOMER_ADVANCE', 'SUPPLIER_ADVANCE', 'STOCK_TRANSFER', 'DAMAGE', 'CASH_TRANSFER', 'EXPENSE', 'WITHDRAWAL', 'INVESTMENT', 'ORDER', 'WARRANTY_REQUEST');

-- CreateTable
CREATE TABLE "policy_texts" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL DEFAULT '',
    "key" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "policy_texts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_methods" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" "PaymentMethodType" NOT NULL,
    "accountNo" TEXT,
    "logoKey" TEXT,
    "directorId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_method_branches" (
    "paymentMethodId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,

    CONSTRAINT "payment_method_branches_pkey" PRIMARY KEY ("paymentMethodId","branchId")
);

-- CreateTable
CREATE TABLE "document_sequences" (
    "docType" "DocumentType" NOT NULL,
    "lastValue" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_sequences_pkey" PRIMARY KEY ("docType")
);

-- CreateIndex
CREATE UNIQUE INDEX "policy_texts_branchId_key_key" ON "policy_texts"("branchId", "key");

-- CreateIndex
CREATE UNIQUE INDEX "payment_methods_name_key" ON "payment_methods"("name");

-- CreateIndex
CREATE INDEX "payment_methods_isActive_idx" ON "payment_methods"("isActive");

-- CreateIndex
CREATE INDEX "payment_methods_directorId_idx" ON "payment_methods"("directorId");

-- CreateIndex
CREATE INDEX "payment_method_branches_branchId_idx" ON "payment_method_branches"("branchId");

-- AddForeignKey
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_directorId_fkey" FOREIGN KEY ("directorId") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_method_branches" ADD CONSTRAINT "payment_method_branches_paymentMethodId_fkey" FOREIGN KEY ("paymentMethodId") REFERENCES "payment_methods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_method_branches" ADD CONSTRAINT "payment_method_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
