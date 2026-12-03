-- Step 05: work shift types (one set of hours, or hours per weekday),
-- weekend days, break times, and shifts per department. Existing shifts are
-- REGULAR and keep their hours.
-- CreateEnum
CREATE TYPE "WorkShiftType" AS ENUM ('REGULAR', 'SCHEDULED');

-- CreateEnum
CREATE TYPE "Weekday" AS ENUM ('SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY');

-- AlterTable
ALTER TABLE "work_shifts" ADD COLUMN     "type" "WorkShiftType" NOT NULL DEFAULT 'REGULAR',
ADD COLUMN     "weekendDays" "Weekday"[] DEFAULT ARRAY[]::"Weekday"[],
ALTER COLUMN "startTime" DROP NOT NULL,
ALTER COLUMN "endTime" DROP NOT NULL;

-- CreateTable
CREATE TABLE "work_shift_days" (
    "workShiftId" TEXT NOT NULL,
    "weekday" "Weekday" NOT NULL,
    "startTime" TIME(0) NOT NULL,
    "endTime" TIME(0) NOT NULL,

    CONSTRAINT "work_shift_days_pkey" PRIMARY KEY ("workShiftId","weekday")
);

-- CreateTable
CREATE TABLE "break_times" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "durationMinutes" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "break_times_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "work_shift_breaks" (
    "workShiftId" TEXT NOT NULL,
    "breakTimeId" TEXT NOT NULL,

    CONSTRAINT "work_shift_breaks_pkey" PRIMARY KEY ("workShiftId","breakTimeId")
);

-- CreateTable
CREATE TABLE "department_work_shifts" (
    "departmentId" TEXT NOT NULL,
    "workShiftId" TEXT NOT NULL,

    CONSTRAINT "department_work_shifts_pkey" PRIMARY KEY ("departmentId","workShiftId")
);

-- CreateIndex
CREATE UNIQUE INDEX "break_times_name_key" ON "break_times"("name");

-- CreateIndex
CREATE INDEX "work_shift_breaks_breakTimeId_idx" ON "work_shift_breaks"("breakTimeId");

-- CreateIndex
CREATE INDEX "department_work_shifts_workShiftId_idx" ON "department_work_shifts"("workShiftId");

-- AddForeignKey
ALTER TABLE "work_shift_days" ADD CONSTRAINT "work_shift_days_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "work_shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_shift_breaks" ADD CONSTRAINT "work_shift_breaks_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "work_shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "work_shift_breaks" ADD CONSTRAINT "work_shift_breaks_breakTimeId_fkey" FOREIGN KEY ("breakTimeId") REFERENCES "break_times"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department_work_shifts" ADD CONSTRAINT "department_work_shifts_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "department_work_shifts" ADD CONSTRAINT "department_work_shifts_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "work_shifts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- A REGULAR shift has its hours on the shift; a SCHEDULED one has them per
-- day (work_shift_days) and none on the shift.
ALTER TABLE "work_shifts" ADD CONSTRAINT "work_shifts_hours_match_type" CHECK (
  ("type" = 'REGULAR' AND "startTime" IS NOT NULL AND "endTime" IS NOT NULL)
  OR ("type" = 'SCHEDULED' AND "startTime" IS NULL AND "endTime" IS NULL)
);
