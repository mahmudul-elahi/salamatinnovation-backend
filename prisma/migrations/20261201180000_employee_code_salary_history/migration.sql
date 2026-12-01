-- Employee codes (EMP-0001), optional salary (set by salaries:write), and an
-- append-only change history.
-- CreateEnum
CREATE TYPE "EmployeeHistoryAction" AS ENUM ('CREATED', 'UPDATED', 'DELETED', 'RESTORED');

-- AlterTable
ALTER TABLE "employees" ADD COLUMN     "employeeNo" SERIAL NOT NULL,
ALTER COLUMN "salary" DROP NOT NULL;

-- CreateTable
CREATE TABLE "employee_history" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "action" "EmployeeHistoryAction" NOT NULL,
    "field" TEXT,
    "oldValue" TEXT,
    "newValue" TEXT,
    "changedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_history_employeeId_createdAt_idx" ON "employee_history"("employeeId", "createdAt");

-- Data: number existing employees in the order they were created (EMP-0001
-- is the oldest), then continue the sequence after the highest number.
UPDATE "employees" e
SET "employeeNo" = r.n
FROM (
  SELECT "userId", ROW_NUMBER() OVER (ORDER BY "createdAt", "userId") AS n
  FROM "employees"
) r
WHERE r."userId" = e."userId";

SELECT setval(
  pg_get_serial_sequence('"employees"', 'employeeNo'),
  COALESCE((SELECT MAX("employeeNo") FROM "employees"), 0) + 1,
  false
);

-- CreateIndex
CREATE UNIQUE INDEX "employees_employeeNo_key" ON "employees"("employeeNo");

-- AddForeignKey
ALTER TABLE "employee_history" ADD CONSTRAINT "employee_history_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_history" ADD CONSTRAINT "employee_history_changedById_fkey" FOREIGN KEY ("changedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

