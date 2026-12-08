-- CreateEnum
CREATE TYPE "SalesChannel" AS ENUM ('POS', 'ONLINE');

-- CreateEnum
CREATE TYPE "OfferType" AS ENUM ('FLASH_SALE', 'CAMPAIGN', 'REGULAR');

-- CreateEnum
CREATE TYPE "DeviceCondition" AS ENUM ('BRAND_NEW', 'LIKE_NEW', 'GOOD', 'FAIR', 'POOR');

-- CreateEnum
CREATE TYPE "SellRequestStatus" AS ENUM ('PENDING', 'CONTACTED', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "SeoEntityType" ADD VALUE 'PRE_OWNED';

-- DropIndex
DROP INDEX "cart_items_accountId_variantId_key";

-- AlterTable
ALTER TABLE "cart_items" ADD COLUMN     "lineKey" TEXT,
ADD COLUMN     "preOwnedId" TEXT;
UPDATE "cart_items" SET "lineKey" = "variantId";
ALTER TABLE "cart_items" ALTER COLUMN "lineKey" SET NOT NULL;

-- AlterTable
ALTER TABLE "contacts" ADD COLUMN     "loyaltyPoints" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "order_items" ADD COLUMN     "couponDiscount" DECIMAL(15,4) NOT NULL DEFAULT 0,
ADD COLUMN     "preOwnedId" TEXT;

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "couponId" TEXT;

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "couponDiscount" DECIMAL(15,4) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "couponCode" VARCHAR(50),
ADD COLUMN     "couponDiscount" DECIMAL(15,4) NOT NULL DEFAULT 0,
ADD COLUMN     "couponId" TEXT;

-- CreateTable
CREATE TABLE "coupons" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(50) NOT NULL,
    "discountType" "DiscountType" NOT NULL,
    "discountValue" DECIMAL(15,4) NOT NULL,
    "minPurchase" DECIMAL(15,4),
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "usageLimit" INTEGER,
    "perCustomerLimit" INTEGER DEFAULT 1,
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "channels" "SalesChannel"[],
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "minTierId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "coupons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "coupon_targets" (
    "id" TEXT NOT NULL,
    "couponId" TEXT NOT NULL,
    "productId" TEXT,
    "categoryId" TEXT,
    "brandId" TEXT,
    "preOwnedId" TEXT,

    CONSTRAINT "coupon_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offers" (
    "id" TEXT NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "slug" VARCHAR(255) NOT NULL,
    "description" TEXT,
    "bannerFileId" TEXT,
    "type" "OfferType" NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "offers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "offer_items" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,
    "discountType" "DiscountType",
    "discountAmount" DECIMAL(15,4),
    "specialPrice" DECIMAL(15,4),
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "offer_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "elite_tiers" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "tagline" VARCHAR(255),
    "logoFileId" TEXT,
    "bannerFileId" TEXT,
    "benefits" TEXT[],
    "minPoints" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "elite_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_entries" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "orderId" TEXT,
    "points" INTEGER NOT NULL,
    "balanceAfter" INTEGER NOT NULL,
    "tierReached" VARCHAR(100),
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emi_banks" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "gatewayKey" VARCHAR(100),
    "logoFileId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "emi_banks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "emi_tenures" (
    "bankId" TEXT NOT NULL,
    "months" INTEGER NOT NULL,
    "chargeRate" DECIMAL(7,4) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "emi_tenures_pkey" PRIMARY KEY ("bankId","months")
);

-- CreateTable
CREATE TABLE "pre_owned" (
    "id" TEXT NOT NULL,
    "serialUnitId" TEXT NOT NULL,
    "price" DECIMAL(15,4) NOT NULL,
    "discountType" "DiscountType",
    "discountValue" DECIMAL(15,4) NOT NULL DEFAULT 0,
    "bookingAmount" DECIMAL(15,4),
    "purchasePoint" INTEGER NOT NULL DEFAULT 0,
    "batteryHealth" VARCHAR(100),
    "hasBox" BOOLEAN NOT NULL DEFAULT false,
    "chargingTime" VARCHAR(100),
    "officialWarranty" VARCHAR(255),
    "description" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pre_owned_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pre_owned_images" (
    "id" TEXT NOT NULL,
    "preOwnedId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "pre_owned_images_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pre_owned_attributes" (
    "preOwnedId" TEXT NOT NULL,
    "attributeValueId" TEXT NOT NULL,

    CONSTRAINT "pre_owned_attributes_pkey" PRIMARY KEY ("preOwnedId","attributeValueId")
);

-- CreateTable
CREATE TABLE "pre_owned_care_plans" (
    "preOwnedId" TEXT NOT NULL,
    "carePlanId" TEXT NOT NULL,

    CONSTRAINT "pre_owned_care_plans_pkey" PRIMARY KEY ("preOwnedId","carePlanId")
);

-- CreateTable
CREATE TABLE "pre_owned_gifts" (
    "preOwnedId" TEXT NOT NULL,
    "variantId" TEXT NOT NULL,

    CONSTRAINT "pre_owned_gifts_pkey" PRIMARY KEY ("preOwnedId","variantId")
);

-- CreateTable
CREATE TABLE "sell_requests" (
    "id" TEXT NOT NULL,
    "seq" SERIAL NOT NULL,
    "accountId" TEXT,
    "contactId" TEXT,
    "phone" VARCHAR(20) NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "categoryId" TEXT,
    "brandId" TEXT,
    "districtId" INTEGER,
    "model" VARCHAR(191) NOT NULL,
    "condition" "DeviceCondition" NOT NULL,
    "ram" VARCHAR(50),
    "storage" VARCHAR(50),
    "color" VARCHAR(50),
    "isExchangePossible" BOOLEAN NOT NULL DEFAULT false,
    "askingPrice" DECIMAL(15,4) NOT NULL,
    "isNegotiable" BOOLEAN NOT NULL DEFAULT false,
    "videoUrl" VARCHAR(500),
    "description" VARCHAR(2000),
    "features" JSONB NOT NULL DEFAULT '[]',
    "status" "SellRequestStatus" NOT NULL DEFAULT 'PENDING',
    "adminNote" VARCHAR(2000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sell_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sell_request_images" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fileId" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "sell_request_images_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "coupons_code_key" ON "coupons"("code");

-- CreateIndex
CREATE INDEX "coupons_isPublic_isActive_endDate_idx" ON "coupons"("isPublic", "isActive", "endDate");

-- CreateIndex
CREATE INDEX "coupons_minTierId_idx" ON "coupons"("minTierId");

-- CreateIndex
CREATE INDEX "coupon_targets_couponId_idx" ON "coupon_targets"("couponId");

-- CreateIndex
CREATE INDEX "coupon_targets_productId_idx" ON "coupon_targets"("productId");

-- CreateIndex
CREATE INDEX "coupon_targets_categoryId_idx" ON "coupon_targets"("categoryId");

-- CreateIndex
CREATE INDEX "coupon_targets_brandId_idx" ON "coupon_targets"("brandId");

-- CreateIndex
CREATE INDEX "coupon_targets_preOwnedId_idx" ON "coupon_targets"("preOwnedId");

-- CreateIndex
CREATE UNIQUE INDEX "offers_slug_key" ON "offers"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "offers_bannerFileId_key" ON "offers"("bannerFileId");

-- CreateIndex
CREATE INDEX "offers_isActive_startsAt_endsAt_idx" ON "offers"("isActive", "startsAt", "endsAt");

-- CreateIndex
CREATE INDEX "offer_items_variantId_idx" ON "offer_items"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "offer_items_offerId_variantId_key" ON "offer_items"("offerId", "variantId");

-- CreateIndex
CREATE UNIQUE INDEX "elite_tiers_name_key" ON "elite_tiers"("name");

-- CreateIndex
CREATE UNIQUE INDEX "elite_tiers_logoFileId_key" ON "elite_tiers"("logoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "elite_tiers_bannerFileId_key" ON "elite_tiers"("bannerFileId");

-- CreateIndex
CREATE UNIQUE INDEX "elite_tiers_minPoints_key" ON "elite_tiers"("minPoints");

-- CreateIndex
CREATE INDEX "loyalty_entries_contactId_createdAt_idx" ON "loyalty_entries"("contactId", "createdAt");

-- CreateIndex
CREATE INDEX "loyalty_entries_orderId_idx" ON "loyalty_entries"("orderId");

-- CreateIndex
CREATE UNIQUE INDEX "emi_banks_name_key" ON "emi_banks"("name");

-- CreateIndex
CREATE UNIQUE INDEX "emi_banks_logoFileId_key" ON "emi_banks"("logoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "pre_owned_serialUnitId_key" ON "pre_owned"("serialUnitId");

-- CreateIndex
CREATE INDEX "pre_owned_isActive_createdAt_idx" ON "pre_owned"("isActive", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "pre_owned_images_fileId_key" ON "pre_owned_images"("fileId");

-- CreateIndex
CREATE INDEX "pre_owned_images_preOwnedId_sortOrder_idx" ON "pre_owned_images"("preOwnedId", "sortOrder");

-- CreateIndex
CREATE INDEX "pre_owned_attributes_attributeValueId_idx" ON "pre_owned_attributes"("attributeValueId");

-- CreateIndex
CREATE INDEX "pre_owned_care_plans_carePlanId_idx" ON "pre_owned_care_plans"("carePlanId");

-- CreateIndex
CREATE INDEX "pre_owned_gifts_variantId_idx" ON "pre_owned_gifts"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_requests_seq_key" ON "sell_requests"("seq");

-- CreateIndex
CREATE INDEX "sell_requests_status_createdAt_idx" ON "sell_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "sell_requests_accountId_createdAt_idx" ON "sell_requests"("accountId", "createdAt");

-- CreateIndex
CREATE INDEX "sell_requests_contactId_idx" ON "sell_requests"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "sell_request_images_fileId_key" ON "sell_request_images"("fileId");

-- CreateIndex
CREATE INDEX "sell_request_images_requestId_sortOrder_idx" ON "sell_request_images"("requestId", "sortOrder");

-- CreateIndex
CREATE INDEX "cart_items_preOwnedId_idx" ON "cart_items"("preOwnedId");

-- CreateIndex
CREATE UNIQUE INDEX "cart_items_accountId_lineKey_key" ON "cart_items"("accountId", "lineKey");

-- CreateIndex
CREATE INDEX "order_items_preOwnedId_idx" ON "order_items"("preOwnedId");

-- CreateIndex
CREATE INDEX "orders_couponId_idx" ON "orders"("couponId");

-- CreateIndex
CREATE INDEX "sales_couponId_idx" ON "sales"("couponId");

-- AddForeignKey
ALTER TABLE "orders" ADD CONSTRAINT "orders_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cart_items" ADD CONSTRAINT "cart_items_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_minTierId_fkey" FOREIGN KEY ("minTierId") REFERENCES "elite_tiers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_targets" ADD CONSTRAINT "coupon_targets_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_targets" ADD CONSTRAINT "coupon_targets_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_targets" ADD CONSTRAINT "coupon_targets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_targets" ADD CONSTRAINT "coupon_targets_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "coupon_targets" ADD CONSTRAINT "coupon_targets_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offers" ADD CONSTRAINT "offers_bannerFileId_fkey" FOREIGN KEY ("bannerFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "offers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "offer_items" ADD CONSTRAINT "offer_items_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elite_tiers" ADD CONSTRAINT "elite_tiers_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "elite_tiers" ADD CONSTRAINT "elite_tiers_bannerFileId_fkey" FOREIGN KEY ("bannerFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_entries" ADD CONSTRAINT "loyalty_entries_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_entries" ADD CONSTRAINT "loyalty_entries_orderId_fkey" FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emi_banks" ADD CONSTRAINT "emi_banks_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "emi_tenures" ADD CONSTRAINT "emi_tenures_bankId_fkey" FOREIGN KEY ("bankId") REFERENCES "emi_banks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned" ADD CONSTRAINT "pre_owned_serialUnitId_fkey" FOREIGN KEY ("serialUnitId") REFERENCES "serial_units"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_images" ADD CONSTRAINT "pre_owned_images_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_images" ADD CONSTRAINT "pre_owned_images_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_attributes" ADD CONSTRAINT "pre_owned_attributes_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_attributes" ADD CONSTRAINT "pre_owned_attributes_attributeValueId_fkey" FOREIGN KEY ("attributeValueId") REFERENCES "attribute_values"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_care_plans" ADD CONSTRAINT "pre_owned_care_plans_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_care_plans" ADD CONSTRAINT "pre_owned_care_plans_carePlanId_fkey" FOREIGN KEY ("carePlanId") REFERENCES "care_plans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_gifts" ADD CONSTRAINT "pre_owned_gifts_preOwnedId_fkey" FOREIGN KEY ("preOwnedId") REFERENCES "pre_owned"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned_gifts" ADD CONSTRAINT "pre_owned_gifts_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_requests" ADD CONSTRAINT "sell_requests_accountId_fkey" FOREIGN KEY ("accountId") REFERENCES "customer_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_requests" ADD CONSTRAINT "sell_requests_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_requests" ADD CONSTRAINT "sell_requests_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_requests" ADD CONSTRAINT "sell_requests_brandId_fkey" FOREIGN KEY ("brandId") REFERENCES "brands"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_requests" ADD CONSTRAINT "sell_requests_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_request_images" ADD CONSTRAINT "sell_request_images_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "sell_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sell_request_images" ADD CONSTRAINT "sell_request_images_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_couponId_fkey" FOREIGN KEY ("couponId") REFERENCES "coupons"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
