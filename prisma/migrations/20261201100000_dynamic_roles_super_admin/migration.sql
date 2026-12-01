-- Roles become runtime data; the super admin becomes a flag on one user.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "isSuperAdmin" BOOLEAN,
ALTER COLUMN "roleId" DROP NOT NULL;

-- CreateIndex: NULLs are distinct, so only one row can hold TRUE.
CREATE UNIQUE INDEX "users_isSuperAdmin_key" ON "users"("isSuperAdmin");

-- Data: the oldest active holder of the old built-in "admin" role becomes the
-- super admin (who has no role). Other users keep their roles unchanged.
UPDATE "users"
SET "isSuperAdmin" = TRUE, "roleId" = NULL
WHERE "id" = (
  SELECT u."id"
  FROM "users" u
  JOIN "roles" r ON r."id" = u."roleId"
  WHERE r."slug" = 'admin' AND u."deletedAt" IS NULL
  ORDER BY u."createdAt"
  LIMIT 1
);

-- Data: drop the old "admin" role if that leaves it without users; the super
-- admin replaces it. Its role_permissions rows cascade.
DELETE FROM "roles" r
WHERE r."slug" = 'admin'
  AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."roleId" = r."id");

-- Prisma does not model CHECK constraints; they live only in migrations.
-- isSuperAdmin is TRUE or NULL, never FALSE (FALSE would defeat the unique index).
ALTER TABLE "users" ADD CONSTRAINT "users_isSuperAdmin_true_or_null"
  CHECK ("isSuperAdmin" IS NULL OR "isSuperAdmin" = TRUE);
-- The super admin has no role; everyone else has exactly one.
ALTER TABLE "users" ADD CONSTRAINT "users_role_unless_super_admin"
  CHECK (("isSuperAdmin" IS TRUE) = ("roleId" IS NULL));

-- DropIndex
DROP INDEX "roles_slug_key";

-- AlterTable
ALTER TABLE "roles" DROP COLUMN "isSystem",
DROP COLUMN "slug";
