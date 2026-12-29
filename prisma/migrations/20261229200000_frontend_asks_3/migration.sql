-- CreateEnum
CREATE TYPE "RsvpStatus" AS ENUM ('GOING', 'WAITING');

-- CreateEnum
CREATE TYPE "ApiClientEnvironment" AS ENUM ('PRODUCTION', 'SANDBOX');

-- AlterEnum
ALTER TYPE "SystemAccount" ADD VALUE 'VAT_PAYABLE';

-- AlterTable
ALTER TABLE "announcements" ADD COLUMN     "remindedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "api_clients" ADD COLUMN     "environment" "ApiClientEnvironment" NOT NULL DEFAULT 'PRODUCTION';

-- AlterTable
ALTER TABLE "attribute_values" ADD COLUMN     "imageFileId" TEXT;

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "logoFileId" TEXT;

-- AlterTable
ALTER TABLE "care_plans" ADD COLUMN     "imageFileId" TEXT;

-- AlterTable
ALTER TABLE "company_events" ADD COLUMN     "mealOptions" TEXT[] DEFAULT ARRAY[]::TEXT[];

-- AlterTable
ALTER TABLE "coupon_targets" ADD COLUMN     "allPreOwned" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "event_rsvps" ADD COLUMN     "checkedInAt" TIMESTAMP(3),
ADD COLUMN     "mealChoice" VARCHAR(100),
ADD COLUMN     "status" "RsvpStatus" NOT NULL DEFAULT 'GOING';

-- AlterTable
ALTER TABLE "faqs" ADD COLUMN     "views" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "file_folders" ADD COLUMN     "pinHash" TEXT;

-- AlterTable
ALTER TABLE "journal_lines" ADD COLUMN     "description" VARCHAR(500);

-- AlterTable
ALTER TABLE "news_posts" ADD COLUMN     "metaDescription" VARCHAR(500),
ADD COLUMN     "metaTitle" VARCHAR(255);

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "product_variants" ADD COLUMN     "isInStock" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "product_videos" ADD COLUMN     "fileId" TEXT,
ALTER COLUMN "url" DROP NOT NULL;

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "warrantyTextId" TEXT;

-- AlterTable
ALTER TABLE "team_members" ADD COLUMN     "isActive" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "vlogs" ADD COLUMN     "createdById" TEXT;

-- CreateTable
CREATE TABLE "shift_swaps" (
    "id" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "employeeId" TEXT NOT NULL,
    "employeeShiftId" TEXT NOT NULL,
    "otherEmployeeId" TEXT NOT NULL,
    "otherShiftId" TEXT NOT NULL,
    "reason" VARCHAR(1000) NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "comment" VARCHAR(1000),
    "requestedById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shift_swaps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "warranty_texts" (
    "id" TEXT NOT NULL,
    "text" VARCHAR(5000) NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "warranty_texts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "barcode_label_designs" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "widthMm" DECIMAL(6,2) NOT NULL,
    "heightMm" DECIMAL(6,2) NOT NULL,
    "fields" JSONB NOT NULL,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "barcode_label_designs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "shift_swaps_employeeId_date_idx" ON "shift_swaps"("employeeId", "date");

-- CreateIndex
CREATE INDEX "shift_swaps_otherEmployeeId_date_idx" ON "shift_swaps"("otherEmployeeId", "date");

-- CreateIndex
CREATE INDEX "shift_swaps_status_createdAt_idx" ON "shift_swaps"("status", "createdAt");

-- CreateIndex
CREATE INDEX "shift_swaps_employeeShiftId_idx" ON "shift_swaps"("employeeShiftId");

-- CreateIndex
CREATE INDEX "shift_swaps_otherShiftId_idx" ON "shift_swaps"("otherShiftId");

-- CreateIndex
CREATE UNIQUE INDEX "barcode_label_designs_name_key" ON "barcode_label_designs"("name");

-- CreateIndex
CREATE UNIQUE INDEX "attribute_values_imageFileId_key" ON "attribute_values"("imageFileId");

-- CreateIndex
CREATE UNIQUE INDEX "branches_logoFileId_key" ON "branches"("logoFileId");

-- CreateIndex
CREATE UNIQUE INDEX "care_plans_imageFileId_key" ON "care_plans"("imageFileId");

-- CreateIndex
CREATE INDEX "product_videos_fileId_idx" ON "product_videos"("fileId");

-- CreateIndex
CREATE INDEX "products_warrantyTextId_idx" ON "products"("warrantyTextId");

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_employeeShiftId_fkey" FOREIGN KEY ("employeeShiftId") REFERENCES "work_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_otherEmployeeId_fkey" FOREIGN KEY ("otherEmployeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_otherShiftId_fkey" FOREIGN KEY ("otherShiftId") REFERENCES "work_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_swaps" ADD CONSTRAINT "shift_swaps_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attribute_values" ADD CONSTRAINT "attribute_values_imageFileId_fkey" FOREIGN KEY ("imageFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_warrantyTextId_fkey" FOREIGN KEY ("warrantyTextId") REFERENCES "warranty_texts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "barcode_label_designs" ADD CONSTRAINT "barcode_label_designs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vlogs" ADD CONSTRAINT "vlogs_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_videos" ADD CONSTRAINT "product_videos_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "care_plans" ADD CONSTRAINT "care_plans_imageFileId_fkey" FOREIGN KEY ("imageFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- The area list had 17 areas twice. Everything that points at the second one
-- moves to the first, which also takes its delivery charge when it has none.
CREATE TEMPORARY TABLE "area_merge" ("keep" INTEGER NOT NULL, "gone" INTEGER NOT NULL);
INSERT INTO "area_merge" ("keep", "gone")
SELECT m."keep", m."gone"
FROM (VALUES
  (1691, 1682, 'Bagherhat Sadar'),
  (291, 424, 'Banani chairman Bari'),
  (1482, 1496, 'Cox''s bazar-sadar'),
  (1168, 1176, 'Dhopadighirpar'),
  (1358, 1376, 'FATULLAH'),
  (155, 432, 'Gulshan 1'),
  (1, 435, 'Gulshan 2'),
  (1160, 1202, 'Kajal Shah'),
  (40, 576, 'KAKRAIL'),
  (1177, 1186, 'Kumar Para'),
  (485, 484, 'Kuni para'),
  (579, 545, 'MATUAIL'),
  (94, 205, 'Pirer Bag'),
  (197, 391, 'Shatar Kul'),
  (996, 1002, 'sherpur'),
  (193, 577, 'TILPA PARA'),
  (91, 210, 'Tolar Bag')
) AS m("keep", "gone", "name")
-- Only where the second is still that area, in the same district.
JOIN "areas" k ON k."id" = m."keep"
JOIN "areas" g ON g."id" = m."gone"
  AND g."districtId" = k."districtId"
  AND g."name" = m."name";

UPDATE "areas" k SET "shippingCharge" = g."shippingCharge"
FROM "area_merge" m JOIN "areas" g ON g."id" = m."gone"
WHERE k."id" = m."keep" AND k."shippingCharge" IS NULL AND g."shippingCharge" IS NOT NULL;

UPDATE "contacts" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
UPDATE "contact_addresses" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
UPDATE "partners" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
UPDATE "product_verifications" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
UPDATE "orders" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
UPDATE "outlets" t SET "areaId" = m."keep" FROM "area_merge" m WHERE t."areaId" = m."gone";
DELETE FROM "areas" a USING "area_merge" m WHERE a."id" = m."gone";
DROP TABLE "area_merge";

-- Product videos linked by the full address of our own file become the file.
UPDATE "product_videos" v SET "fileId" = f."id", "url" = NULL
FROM "files" f
WHERE v."fileId" IS NULL
  AND f."kind" = 'VIDEO'
  AND f."id" = substring(v."url" FROM '/api/public/files/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})');
