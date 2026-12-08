-- CreateEnum
CREATE TYPE "AttendanceStatus" AS ENUM ('APPROVED', 'PENDING', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PunchBehavior" AS ENUM ('EARLY', 'REGULAR', 'LATE');

-- CreateEnum
CREATE TYPE "CorrectionType" AS ENUM ('MISSING_PUNCH', 'LATE', 'EARLY_OUT', 'REMOTE_WORK');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'ATTENDANCE_SELFIE';

-- CreateTable
CREATE TABLE "attendance_days" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "branchId" TEXT,
    "workShiftId" TEXT,
    "scheduledMinutes" INTEGER NOT NULL,
    "status" "AttendanceStatus" NOT NULL DEFAULT 'APPROVED',
    "behavior" "PunchBehavior" NOT NULL,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_sessions" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "inAt" TIMESTAMP(3) NOT NULL,
    "outAt" TIMESTAMP(3),
    "workFromHome" BOOLEAN NOT NULL DEFAULT false,
    "inMeta" JSONB,
    "outMeta" JSONB,
    "inNote" VARCHAR(500),
    "outNote" VARCHAR(500),
    "inSelfieFileId" TEXT,
    "outSelfieFileId" TEXT,

    CONSTRAINT "attendance_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_breaks" (
    "id" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "breakTimeId" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL,
    "endedAt" TIMESTAMP(3),

    CONSTRAINT "attendance_breaks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_corrections" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "type" "CorrectionType" NOT NULL,
    "sessionId" TEXT,
    "inAt" TIMESTAMP(3),
    "outAt" TIMESTAMP(3),
    "note" VARCHAR(1000),
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "undo" JSONB,
    "comment" VARCHAR(1000),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "attendance_days_date_idx" ON "attendance_days"("date");

-- CreateIndex
CREATE INDEX "attendance_days_branchId_date_idx" ON "attendance_days"("branchId", "date");

-- CreateIndex
CREATE INDEX "attendance_days_workShiftId_idx" ON "attendance_days"("workShiftId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_days_employeeId_date_key" ON "attendance_days"("employeeId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_sessions_inSelfieFileId_key" ON "attendance_sessions"("inSelfieFileId");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_sessions_outSelfieFileId_key" ON "attendance_sessions"("outSelfieFileId");

-- CreateIndex
CREATE INDEX "attendance_sessions_dayId_inAt_idx" ON "attendance_sessions"("dayId", "inAt");

-- CreateIndex
CREATE INDEX "attendance_breaks_dayId_startedAt_idx" ON "attendance_breaks"("dayId", "startedAt");

-- CreateIndex
CREATE INDEX "attendance_breaks_breakTimeId_idx" ON "attendance_breaks"("breakTimeId");

-- CreateIndex
CREATE INDEX "attendance_breaks_endedAt_idx" ON "attendance_breaks"("endedAt");

-- CreateIndex
CREATE INDEX "attendance_corrections_employeeId_date_idx" ON "attendance_corrections"("employeeId", "date");

-- CreateIndex
CREATE INDEX "attendance_corrections_status_createdAt_idx" ON "attendance_corrections"("status", "createdAt");

-- CreateIndex
CREATE INDEX "attendance_corrections_sessionId_idx" ON "attendance_corrections"("sessionId");

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_days" ADD CONSTRAINT "attendance_days_workShiftId_fkey" FOREIGN KEY ("workShiftId") REFERENCES "work_shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "attendance_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_inSelfieFileId_fkey" FOREIGN KEY ("inSelfieFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_outSelfieFileId_fkey" FOREIGN KEY ("outSelfieFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_dayId_fkey" FOREIGN KEY ("dayId") REFERENCES "attendance_days"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_breakTimeId_fkey" FOREIGN KEY ("breakTimeId") REFERENCES "break_times"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "attendance_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_times" CHECK ("outAt" IS NULL OR "outAt" >= "inAt");
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_times" CHECK ("endedAt" IS NULL OR "endedAt" >= "startedAt");
-- One break at a time.
CREATE UNIQUE INDEX "attendance_breaks_open" ON "attendance_breaks"("dayId") WHERE "endedAt" IS NULL;
