-- CreateEnum
CREATE TYPE "CourierProvider" AS ENUM ('PATHAO', 'STEADFAST', 'REDX');

-- CreateEnum
CREATE TYPE "ShipmentState" AS ENUM ('BOOKED', 'IN_TRANSIT', 'ON_HOLD', 'DELIVERED', 'PARTIAL', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ShipmentEventSource" AS ENUM ('BOOKING', 'WEBHOOK', 'TRACKING', 'SYNC', 'IMPORT');

-- AlterTable
ALTER TABLE "customer_accounts" ADD COLUMN     "phoneVerifiedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "shipments" (
    "id" TEXT NOT NULL,
    "provider" "CourierProvider" NOT NULL,
    "consignmentId" VARCHAR(60) NOT NULL,
    "trackingCode" VARCHAR(60),
    "trackingLink" VARCHAR(500),
    "invoiceNumber" VARCHAR(60),
    "saleId" TEXT,
    "branchId" TEXT,
    "storeName" VARCHAR(191),
    "recipientName" VARCHAR(191) NOT NULL,
    "recipientPhone" VARCHAR(30) NOT NULL,
    "address" VARCHAR(1000) NOT NULL,
    "area" VARCHAR(300),
    "itemType" VARCHAR(30),
    "deliveryType" VARCHAR(30),
    "quantity" INTEGER,
    "weightKg" DECIMAL(8,3),
    "amount" DECIMAL(15,4) NOT NULL,
    "isExchange" BOOLEAN NOT NULL DEFAULT false,
    "note" VARCHAR(1000),
    "status" VARCHAR(100) NOT NULL,
    "state" "ShipmentState" NOT NULL DEFAULT 'BOOKED',
    "paymentStatus" VARCHAR(50),
    "deliveryFee" DECIMAL(15,4),
    "discount" DECIMAL(15,4),
    "bookedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "statusAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shipments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shipment_events" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "source" "ShipmentEventSource" NOT NULL,
    "status" VARCHAR(100) NOT NULL,
    "message" VARCHAR(500),
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shipment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fraud_checks" (
    "phone" VARCHAR(20) NOT NULL,
    "couriers" JSONB NOT NULL,
    "success" INTEGER NOT NULL,
    "cancelled" INTEGER NOT NULL,
    "checkedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "fraud_checks_pkey" PRIMARY KEY ("phone")
);

-- CreateTable
CREATE TABLE "telesales" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "contactId" TEXT,
    "isExistingCustomer" BOOLEAN NOT NULL DEFAULT false,
    "customerName" VARCHAR(191),
    "customerPhone" VARCHAR(20) NOT NULL,
    "address" VARCHAR(500),
    "productId" TEXT,
    "customProduct" VARCHAR(255),
    "media" VARCHAR(50),
    "note" VARCHAR(2000),
    "resultId" TEXT,
    "salesmanId" TEXT,
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telesales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telesale_results" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "color" VARCHAR(20),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telesale_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shipments_bookedAt_idx" ON "shipments"("bookedAt");

-- CreateIndex
CREATE INDEX "shipments_saleId_idx" ON "shipments"("saleId");

-- CreateIndex
CREATE INDEX "shipments_branchId_idx" ON "shipments"("branchId");

-- CreateIndex
CREATE INDEX "shipments_recipientPhone_idx" ON "shipments"("recipientPhone");

-- CreateIndex
CREATE UNIQUE INDEX "shipments_provider_consignmentId_key" ON "shipments"("provider", "consignmentId");

-- CreateIndex
CREATE INDEX "shipment_events_shipmentId_at_idx" ON "shipment_events"("shipmentId", "at");

-- CreateIndex
CREATE INDEX "telesales_date_idx" ON "telesales"("date");

-- CreateIndex
CREATE INDEX "telesales_contactId_idx" ON "telesales"("contactId");

-- CreateIndex
CREATE INDEX "telesales_customerPhone_idx" ON "telesales"("customerPhone");

-- CreateIndex
CREATE INDEX "telesales_resultId_idx" ON "telesales"("resultId");

-- CreateIndex
CREATE INDEX "telesales_salesmanId_idx" ON "telesales"("salesmanId");

-- CreateIndex
CREATE UNIQUE INDEX "telesale_results_name_key" ON "telesale_results"("name");

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_saleId_fkey" FOREIGN KEY ("saleId") REFERENCES "sales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shipment_events" ADD CONSTRAINT "shipment_events_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "shipments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telesales" ADD CONSTRAINT "telesales_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telesales" ADD CONSTRAINT "telesales_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telesales" ADD CONSTRAINT "telesales_resultId_fkey" FOREIGN KEY ("resultId") REFERENCES "telesale_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telesales" ADD CONSTRAINT "telesales_salesmanId_fkey" FOREIGN KEY ("salesmanId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telesales" ADD CONSTRAINT "telesales_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

