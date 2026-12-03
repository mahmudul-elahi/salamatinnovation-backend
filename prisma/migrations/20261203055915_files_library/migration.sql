-- Files library (step 08). Every stored file gets a row in "files"; the
-- employee photo and document columns and payment method logos, and the
-- logo keys in settings, move onto it. Existing objects stay where they are.

-- CreateEnum
CREATE TYPE "FilePurpose" AS ENUM ('MEDIA', 'PUBLIC_IMAGE', 'EMPLOYEE_PHOTO', 'EMPLOYEE_DOCUMENT');
CREATE TYPE "FileKind" AS ENUM ('IMAGE', 'PDF', 'VIDEO', 'DOCUMENT', 'SPREADSHEET');
CREATE TYPE "FileStatus" AS ENUM ('PENDING', 'SCANNING', 'READY');

-- CreateTable
CREATE TABLE "file_folders" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "parentId" TEXT,
    "isLocked" BOOLEAN NOT NULL DEFAULT false,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "file_folders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "files" (
    "id" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "purpose" "FilePurpose" NOT NULL,
    "kind" "FileKind" NOT NULL,
    "status" "FileStatus" NOT NULL DEFAULT 'PENDING',
    "originalName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "width" INTEGER,
    "height" INTEGER,
    "altText" TEXT,
    "variants" JSONB NOT NULL DEFAULT '{}',
    "isPublic" BOOLEAN NOT NULL DEFAULT false,
    "folderId" TEXT,
    "scannedAt" TIMESTAMP(3),
    "legacyUrl" TEXT,
    "uploadedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "files_pkey" PRIMARY KEY ("id")
);

-- New link columns (fileId becomes NOT NULL once filled).
ALTER TABLE "employees" ADD COLUMN "photoFileId" TEXT;
ALTER TABLE "employee_documents" ADD COLUMN "fileId" TEXT;
ALTER TABLE "payment_methods" ADD COLUMN "logoFileId" TEXT;

-- Employee photos: the 512 px WebP, with the 128 px thumbnail as a variant.
-- Their size was not recorded before; 0 until the file is replaced.
INSERT INTO "files" ("id", "key", "purpose", "kind", "status", "originalName", "mimeType", "size", "width", "height", "variants", "uploadedById", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, e."photoKey", 'EMPLOYEE_PHOTO', 'IMAGE', 'READY', 'photo.webp', 'image/webp', 0, 512, 512,
       CASE WHEN e."photoThumbKey" IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('128', e."photoThumbKey") END,
       e."userId", e."updatedAt", e."updatedAt"
FROM "employees" e
WHERE e."photoKey" IS NOT NULL;

UPDATE "employees" e SET "photoFileId" = f."id"
FROM "files" f WHERE f."key" = e."photoKey";

-- Employee documents.
INSERT INTO "files" ("id", "key", "purpose", "kind", "status", "originalName", "mimeType", "size", "uploadedById", "createdAt", "updatedAt")
SELECT gen_random_uuid()::text, d."fileKey", 'EMPLOYEE_DOCUMENT',
       (CASE
          WHEN d."mimeType" = 'application/pdf' THEN 'PDF'
          WHEN d."mimeType" LIKE 'image/%' THEN 'IMAGE'
          WHEN d."mimeType" LIKE '%sheet%' OR d."mimeType" = 'application/vnd.ms-excel' THEN 'SPREADSHEET'
          ELSE 'DOCUMENT'
        END)::"FileKind",
       'READY', d."fileName", d."mimeType", d."size", d."addedById", d."createdAt", d."createdAt"
FROM "employee_documents" d;

UPDATE "employee_documents" d SET "fileId" = f."id"
FROM "files" f WHERE f."key" = d."fileKey";

-- Public images (step 07 stored keys "public/<uuid>.webp"): the uuid becomes
-- the file id, so links already handed out keep their id.
INSERT INTO "files" ("id", "key", "purpose", "kind", "status", "originalName", "mimeType", "size", "isPublic", "createdAt", "updatedAt")
SELECT DISTINCT substring(k from '^public/([0-9a-f-]{36})\.webp$'), k, 'PUBLIC_IMAGE'::"FilePurpose", 'IMAGE'::"FileKind", 'READY'::"FileStatus", 'image.webp', 'image/webp', 0, true, now(), now()
FROM (
  SELECT s."value" #>> '{}' AS k FROM "settings" s
  WHERE jsonb_typeof(s."value") = 'string' AND s."key" IN ('logo', 'secondaryLogo', 'icon', 'banner', 'shareIcon')
  UNION
  SELECT p."logoKey" FROM "payment_methods" p WHERE p."logoKey" IS NOT NULL
) keys
WHERE k ~ '^public/[0-9a-f-]{36}\.webp$';

UPDATE "settings" s SET "value" = to_jsonb(substring(s."value" #>> '{}' from '^public/([0-9a-f-]{36})\.webp$'))
WHERE jsonb_typeof(s."value") = 'string'
  AND s."key" IN ('logo', 'secondaryLogo', 'icon', 'banner', 'shareIcon')
  AND (s."value" #>> '{}') ~ '^public/[0-9a-f-]{36}\.webp$';

UPDATE "payment_methods" p SET "logoFileId" = substring(p."logoKey" from '^public/([0-9a-f-]{36})\.webp$')
WHERE p."logoKey" ~ '^public/[0-9a-f-]{36}\.webp$';

-- Old columns.
ALTER TABLE "employees" DROP COLUMN "photoKey", DROP COLUMN "photoThumbKey";
ALTER TABLE "employee_documents" DROP COLUMN "fileKey", DROP COLUMN "fileName", DROP COLUMN "mimeType", DROP COLUMN "size";
ALTER TABLE "employee_documents" ALTER COLUMN "fileId" SET NOT NULL;
ALTER TABLE "payment_methods" DROP COLUMN "logoKey";

-- CreateIndex
CREATE INDEX "file_folders_parentId_idx" ON "file_folders"("parentId");
CREATE UNIQUE INDEX "files_key_key" ON "files"("key");
CREATE UNIQUE INDEX "files_legacyUrl_key" ON "files"("legacyUrl");
CREATE INDEX "files_folderId_idx" ON "files"("folderId");
CREATE INDEX "files_purpose_status_createdAt_idx" ON "files"("purpose", "status", "createdAt");
CREATE INDEX "files_status_createdAt_idx" ON "files"("status", "createdAt");
CREATE INDEX "employee_documents_fileId_idx" ON "employee_documents"("fileId");
CREATE INDEX "employees_photoFileId_idx" ON "employees"("photoFileId");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_photoFileId_fkey" FOREIGN KEY ("photoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "file_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "file_folders" ADD CONSTRAINT "file_folders_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "files" ADD CONSTRAINT "files_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "file_folders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "files" ADD CONSTRAINT "files_uploadedById_fkey" FOREIGN KEY ("uploadedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_logoFileId_fkey" FOREIGN KEY ("logoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
