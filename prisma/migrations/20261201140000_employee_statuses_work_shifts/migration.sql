-- Employee status becomes a managed list (was an enum); work shifts are added;
-- gender gets OTHER; deactivating an account becomes a session end reason.

-- AlterEnum
ALTER TYPE "Gender" ADD VALUE 'OTHER';

-- AlterEnum
ALTER TYPE "SessionEndReason" ADD VALUE 'ACCOUNT_DEACTIVATED';

-- CreateTable
CREATE TABLE "employee_statuses" (
    "id" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_statuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_shifts" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "work_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employee_statuses_label_key" ON "employee_statuses"("label");

-- CreateIndex
CREATE UNIQUE INDEX "employee_statuses_code_key" ON "employee_statuses"("code");

-- CreateIndex
CREATE UNIQUE INDEX "work_shifts_name_key" ON "work_shifts"("name");

-- Data: the two former enum values become the first statuses.
INSERT INTO "employee_statuses" ("id", "label", "code", "updatedAt") VALUES
    (gen_random_uuid()::text, 'Permanent', 'PERMANENT', CURRENT_TIMESTAMP),
    (gen_random_uuid()::text, 'Probation', 'PROBATION', CURRENT_TIMESTAMP);

-- AlterTable: point every employee at the matching status row, then drop the enum.
ALTER TABLE "employees" ADD COLUMN "statusId" TEXT,
ADD COLUMN "workShiftId" TEXT;

UPDATE "employees" e
SET "statusId" = s."id"
FROM "employee_statuses" s
WHERE s."code" = e."status"::text;

ALTER TABLE "employees" ALTER COLUMN "statusId" SET NOT NULL;

-- DropIndex
DROP INDEX "employees_status_idx";

ALTER TABLE "employees" DROP COLUMN "status";

-- DropEnum
DROP TYPE "EmployeeStatus";

-- CreateIndex
CREATE INDEX "employees_statusId_idx" ON "employees"("statusId");

-- CreateIndex
CREATE INDEX "employees_workShiftId_idx" ON "employees"("workShiftId");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_statusId_fkey" FOREIGN KEY ("statusId") REFERENCES "employee_statuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "work_shifts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
