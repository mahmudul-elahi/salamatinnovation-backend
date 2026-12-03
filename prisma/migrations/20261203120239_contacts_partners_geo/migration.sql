-- CreateEnum
CREATE TYPE "ContactOrigin" AS ENUM ('ORDER_CONFIRMATION_ONLINE', 'ORDER_CONFIRMATION_OFFLINE', 'POS', 'PURCHASE', 'PEOPLE_CUSTOMER', 'PEOPLE_SUPPLIER', 'STOREFRONT', 'IMPORT', 'MIGRATION');

-- CreateEnum
CREATE TYPE "ContactStatus" AS ENUM ('ACTIVE', 'INACTIVE');

-- CreateEnum
CREATE TYPE "ContactDocumentKind" AS ENUM ('PRICE_LIST', 'AGREEMENT', 'OTHER');

-- CreateEnum
CREATE TYPE "PartnerType" AS ENUM ('DEALER', 'RETAILER', 'B2B', 'FRANCHISE', 'APPLICATION');

-- CreateEnum
CREATE TYPE "PartnerTier" AS ENUM ('PLATINUM', 'GOLD', 'SILVER', 'STANDARD');

-- CreateEnum
CREATE TYPE "PartnerStatus" AS ENUM ('ACTIVE', 'INACTIVE', 'PENDING', 'REJECTED');

-- CreateEnum
CREATE TYPE "PartnerEventType" AS ENUM ('CREATED', 'STATUS_CHANGED', 'TIER_CHANGED', 'TYPE_CHANGED', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "DocumentType" ADD VALUE 'PARTNER';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "FilePurpose" ADD VALUE 'PARTY_IMAGE';
ALTER TYPE "FilePurpose" ADD VALUE 'PARTY_DOCUMENT';

-- CreateTable
CREATE TABLE "contacts" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "businessName" VARCHAR(255),
    "phone" VARCHAR(20) NOT NULL,
    "secondaryPhone" VARCHAR(20),
    "email" VARCHAR(100),
    "isCustomer" BOOLEAN NOT NULL DEFAULT false,
    "isSupplier" BOOLEAN NOT NULL DEFAULT false,
    "isUsedSeller" BOOLEAN NOT NULL DEFAULT false,
    "isOnline" BOOLEAN NOT NULL DEFAULT false,
    "origin" "ContactOrigin" NOT NULL,
    "status" "ContactStatus" NOT NULL DEFAULT 'ACTIVE',
    "rating" SMALLINT,
    "note" VARCHAR(2000),
    "gender" "Gender",
    "dateOfBirth" DATE,
    "platformUrl" VARCHAR(255),
    "orderChannel" VARCHAR(50),
    "tradeLicenseNo" VARCHAR(100),
    "tinNo" VARCHAR(50),
    "address" VARCHAR(500),
    "countryId" INTEGER,
    "districtId" INTEGER,
    "areaId" INTEGER,
    "postcode" VARCHAR(20),
    "photoFileId" TEXT,
    "logoFileId" TEXT,
    "creditLimit" DECIMAL(15,4),
    "createdById" TEXT,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_branches" (
    "contactId" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_branches_pkey" PRIMARY KEY ("contactId","branchId")
);

-- CreateTable
CREATE TABLE "contact_documents" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "kind" "ContactDocumentKind" NOT NULL DEFAULT 'OTHER',
    "name" VARCHAR(150) NOT NULL,
    "fileId" TEXT NOT NULL,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "contact_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "contact_addresses" (
    "id" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "label" VARCHAR(50),
    "recipient" VARCHAR(255),
    "phone" VARCHAR(20),
    "street" VARCHAR(500) NOT NULL,
    "areaId" INTEGER,
    "districtId" INTEGER,
    "countryId" INTEGER,
    "postcode" VARCHAR(20),
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "contact_addresses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "countries" (
    "id" INTEGER NOT NULL,
    "code" VARCHAR(2) NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "countries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "districts" (
    "id" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,

    CONSTRAINT "districts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "areas" (
    "id" INTEGER NOT NULL,
    "districtId" INTEGER NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    "thana" VARCHAR(150),
    "postcode" VARCHAR(20),

    CONSTRAINT "areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partners" (
    "id" TEXT NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "type" "PartnerType" NOT NULL,
    "tier" "PartnerTier" NOT NULL DEFAULT 'STANDARD',
    "status" "PartnerStatus" NOT NULL,
    "name" VARCHAR(255) NOT NULL,
    "businessName" VARCHAR(255) NOT NULL,
    "email" VARCHAR(100),
    "primaryPhone" VARCHAR(20) NOT NULL,
    "secondaryPhone" VARCHAR(20),
    "tradeLicenseNo" VARCHAR(100),
    "tinNo" VARCHAR(50),
    "ownerNidNo" TEXT,
    "address" VARCHAR(500),
    "districtId" INTEGER,
    "areaId" INTEGER,
    "platformUrl" VARCHAR(255),
    "orderChannel" VARCHAR(50),
    "note" VARCHAR(2000),
    "logoFileId" TEXT,
    "ownerPhotoFileId" TEXT,
    "tradeLicenseFileId" TEXT,
    "ownerNidFileId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partners_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "partner_events" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "event" "PartnerEventType" NOT NULL,
    "fromValue" VARCHAR(50),
    "toValue" VARCHAR(50),
    "note" VARCHAR(500),
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "partner_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "contacts_phone_key" ON "contacts"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_photoFileId_key" ON "contacts"("photoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "contacts_logoFileId_key" ON "contacts"("logoFileId");

-- CreateIndex
CREATE INDEX "contacts_name_idx" ON "contacts"("name");

-- CreateIndex
CREATE INDEX "contacts_isCustomer_deletedAt_idx" ON "contacts"("isCustomer", "deletedAt");

-- CreateIndex
CREATE INDEX "contacts_isSupplier_deletedAt_idx" ON "contacts"("isSupplier", "deletedAt");

-- CreateIndex
CREATE INDEX "contacts_isOnline_idx" ON "contacts"("isOnline");

-- CreateIndex
CREATE INDEX "contacts_email_idx" ON "contacts"("email");

-- CreateIndex
CREATE INDEX "contacts_createdAt_idx" ON "contacts"("createdAt");

-- CreateIndex
CREATE INDEX "contact_branches_branchId_idx" ON "contact_branches"("branchId");

-- CreateIndex
CREATE UNIQUE INDEX "contact_documents_fileId_key" ON "contact_documents"("fileId");

-- CreateIndex
CREATE INDEX "contact_documents_contactId_createdAt_idx" ON "contact_documents"("contactId", "createdAt");

-- CreateIndex
CREATE INDEX "contact_addresses_contactId_idx" ON "contact_addresses"("contactId");

-- CreateIndex
CREATE UNIQUE INDEX "countries_code_key" ON "countries"("code");

-- CreateIndex
CREATE INDEX "areas_districtId_idx" ON "areas"("districtId");

-- CreateIndex
CREATE UNIQUE INDEX "partners_code_key" ON "partners"("code");

-- CreateIndex
CREATE UNIQUE INDEX "partners_primaryPhone_key" ON "partners"("primaryPhone");

-- CreateIndex
CREATE UNIQUE INDEX "partners_logoFileId_key" ON "partners"("logoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "partners_ownerPhotoFileId_key" ON "partners"("ownerPhotoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "partners_tradeLicenseFileId_key" ON "partners"("tradeLicenseFileId");

-- CreateIndex
CREATE UNIQUE INDEX "partners_ownerNidFileId_key" ON "partners"("ownerNidFileId");

-- CreateIndex
CREATE INDEX "partners_type_status_idx" ON "partners"("type", "status");

-- CreateIndex
CREATE INDEX "partners_createdAt_idx" ON "partners"("createdAt");

-- CreateIndex
CREATE INDEX "partner_events_partnerId_createdAt_idx" ON "partner_events"("partnerId", "createdAt");

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "countries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_photoFileId_fkey" FOREIGN KEY ("photoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contacts" ADD CONSTRAINT "contacts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_branches" ADD CONSTRAINT "contact_branches_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_branches" ADD CONSTRAINT "contact_branches_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_documents" ADD CONSTRAINT "contact_documents_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_documents" ADD CONSTRAINT "contact_documents_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_documents" ADD CONSTRAINT "contact_documents_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_addresses" ADD CONSTRAINT "contact_addresses_contactId_fkey" FOREIGN KEY ("contactId") REFERENCES "contacts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_addresses" ADD CONSTRAINT "contact_addresses_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_addresses" ADD CONSTRAINT "contact_addresses_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "contact_addresses" ADD CONSTRAINT "contact_addresses_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "countries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "areas" ADD CONSTRAINT "areas_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_districtId_fkey" FOREIGN KEY ("districtId") REFERENCES "districts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_areaId_fkey" FOREIGN KEY ("areaId") REFERENCES "areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_ownerPhotoFileId_fkey" FOREIGN KEY ("ownerPhotoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_tradeLicenseFileId_fkey" FOREIGN KEY ("tradeLicenseFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_ownerNidFileId_fkey" FOREIGN KEY ("ownerNidFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partners" ADD CONSTRAINT "partners_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_events" ADD CONSTRAINT "partner_events_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "partners"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "partner_events" ADD CONSTRAINT "partner_events_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
