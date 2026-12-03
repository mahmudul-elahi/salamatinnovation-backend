-- Step 04: branch type (shop, warehouse, online store) and a unique slug for
-- URLs and per-storefront content. Existing branches are shops, and get the
-- lower-case code as their slug (GUL-01 -> gul-01).

-- CreateEnum
CREATE TYPE "BranchType" AS ENUM ('STORE', 'WAREHOUSE', 'ONLINE');

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "slug" TEXT,
ADD COLUMN     "type" "BranchType" NOT NULL DEFAULT 'STORE';

-- Data: codes are unique and use letters, digits and dashes only, so their
-- lower-case form is a unique, URL-safe slug.
UPDATE "branches" SET "slug" = lower("code");

ALTER TABLE "branches" ALTER COLUMN "slug" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "branches_slug_key" ON "branches"("slug");

-- CreateIndex
CREATE INDEX "branches_type_isActive_idx" ON "branches"("type", "isActive");
