-- CreateEnum
CREATE TYPE "AttendanceMarkCode" AS ENUM ('ABSENT', 'DAY_OFF', 'HOLIDAY');

-- CreateEnum
CREATE TYPE "LeaveAccrual" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "LeaveGrantKind" AS ENUM ('ACCRUAL', 'CARRY_FORWARD', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "LeaveDuration" AS ENUM ('SINGLE_DAY', 'HALF_DAY', 'MULTI_DAY', 'HOURS');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EventType" AS ENUM ('MEETING', 'TRAINING', 'OFFSITE', 'OTHER');

-- CreateEnum
CREATE TYPE "PublishState" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "AnnouncementPriority" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "AssetStatus" AS ENUM ('AVAILABLE', 'ASSIGNED', 'MAINTENANCE', 'RETIRED');

-- CreateEnum
CREATE TYPE "AssetAction" AS ENUM ('PURCHASED', 'ASSIGNED', 'RETURNED', 'REPAIRED', 'RETIRED', 'RESTORED');

-- CreateEnum
CREATE TYPE "AssetCondition" AS ENUM ('GOOD', 'NEEDS_REPAIR', 'DAMAGED', 'LOST');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'HR_ATTACHMENT';

-- CreateTable
CREATE TABLE "asset_categories" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" VARCHAR(10) NOT NULL,
    "lastNumber" INTEGER NOT NULL DEFAULT 0,
    "depreciationRate" DECIMAL(5,2) NOT NULL DEFAULT 0,
    "lifespanMonths" INTEGER,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "asset_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "assets" (
    "id" TEXT NOT NULL,
    "categoryId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "serial" TEXT,
    "purchaseDate" DATE,
    "purchaseCost" DECIMAL(15,4),
    "warrantyUntil" DATE,
    "location" TEXT,
    "note" VARCHAR(1000),
    "status" "AssetStatus" NOT NULL DEFAULT 'AVAILABLE',
    "holderId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_moves" (
    "id" TEXT NOT NULL,
    "assetId" TEXT NOT NULL,
    "action" "AssetAction" NOT NULL,
    "date" DATE NOT NULL,
    "employeeId" TEXT,
    "condition" "AssetCondition",
    "cost" DECIMAL(15,4),
    "note" VARCHAR(1000),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "asset_moves_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_marks" (
    "employeeId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "code" "AttendanceMarkCode" NOT NULL,
    "note" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_marks_pkey" PRIMARY KEY ("employeeId","date")
);

-- CreateTable
CREATE TABLE "holidays" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "repeatsYearly" BOOLEAN NOT NULL DEFAULT false,
    "description" VARCHAR(1000),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_events" (
    "id" TEXT NOT NULL,
    "type" "EventType" NOT NULL DEFAULT 'MEETING',
    "title" TEXT NOT NULL,
    "startsAt" TIMESTAMP(3) NOT NULL,
    "endsAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "description" TEXT,
    "state" "PublishState" NOT NULL DEFAULT 'PUBLISHED',
    "capacity" INTEGER,
    "notifiedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "company_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "event_rsvps" (
    "eventId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_rsvps_pkey" PRIMARY KEY ("eventId","employeeId")
);

-- CreateTable
CREATE TABLE "announcements" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "publishDate" DATE NOT NULL,
    "expiryDate" DATE,
    "priority" "AnnouncementPriority" NOT NULL DEFAULT 'MEDIUM',
    "state" "PublishState" NOT NULL DEFAULT 'PUBLISHED',
    "acknowledgementRequired" BOOLEAN NOT NULL DEFAULT false,
    "notifiedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_receipts" (
    "announcementId" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_receipts_pkey" PRIMARY KEY ("announcementId","employeeId")
);

-- CreateTable
CREATE TABLE "leave_types" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isPaid" BOOLEAN NOT NULL,
    "accrual" "LeaveAccrual" NOT NULL DEFAULT 'MONTHLY',
    "days" DECIMAL(6,2) NOT NULL,
    "carryForward" BOOLEAN NOT NULL DEFAULT false,
    "prorate" BOOLEAN NOT NULL DEFAULT false,
    "isEnabled" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_grants" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "kind" "LeaveGrantKind" NOT NULL,
    "periodStart" DATE NOT NULL,
    "days" DECIMAL(6,2) NOT NULL,
    "note" VARCHAR(500),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "leaveTypeId" TEXT NOT NULL,
    "duration" "LeaveDuration" NOT NULL,
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "startTime" VARCHAR(5),
    "endTime" VARCHAR(5),
    "days" DECIMAL(6,2) NOT NULL,
    "note" VARCHAR(1000),
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "comment" VARCHAR(1000),
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hr_attachments" (
    "id" TEXT NOT NULL,
    "leaveRequestId" TEXT,
    "announcementId" TEXT,
    "fileId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hr_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_event_departments" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_event_departments_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_event_employees" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_event_employees_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_announcement_departments" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_announcement_departments_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateTable
CREATE TABLE "_holiday_departments" (
    "A" TEXT NOT NULL,
    "B" TEXT NOT NULL,

    CONSTRAINT "_holiday_departments_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_name_key" ON "asset_categories"("name");

-- CreateIndex
CREATE UNIQUE INDEX "asset_categories_prefix_key" ON "asset_categories"("prefix");

-- CreateIndex
CREATE UNIQUE INDEX "assets_code_key" ON "assets"("code");

-- CreateIndex
CREATE INDEX "assets_categoryId_idx" ON "assets"("categoryId");

-- CreateIndex
CREATE INDEX "assets_holderId_idx" ON "assets"("holderId");

-- CreateIndex
CREATE INDEX "assets_status_idx" ON "assets"("status");

-- CreateIndex
CREATE INDEX "asset_moves_assetId_createdAt_idx" ON "asset_moves"("assetId", "createdAt");

-- CreateIndex
CREATE INDEX "asset_moves_employeeId_idx" ON "asset_moves"("employeeId");

-- CreateIndex
CREATE INDEX "asset_moves_createdById_idx" ON "asset_moves"("createdById");

-- CreateIndex
CREATE INDEX "holidays_startDate_idx" ON "holidays"("startDate");

-- CreateIndex
CREATE INDEX "company_events_startsAt_idx" ON "company_events"("startsAt");

-- CreateIndex
CREATE INDEX "company_events_createdById_idx" ON "company_events"("createdById");

-- CreateIndex
CREATE INDEX "event_rsvps_employeeId_idx" ON "event_rsvps"("employeeId");

-- CreateIndex
CREATE INDEX "announcements_publishDate_idx" ON "announcements"("publishDate");

-- CreateIndex
CREATE INDEX "announcements_createdById_idx" ON "announcements"("createdById");

-- CreateIndex
CREATE INDEX "announcement_receipts_employeeId_idx" ON "announcement_receipts"("employeeId");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_name_key" ON "leave_types"("name");

-- CreateIndex
CREATE INDEX "leave_grants_leaveTypeId_idx" ON "leave_grants"("leaveTypeId");

-- CreateIndex
CREATE INDEX "leave_grants_periodStart_idx" ON "leave_grants"("periodStart");

-- CreateIndex
CREATE UNIQUE INDEX "leave_grants_employeeId_leaveTypeId_kind_periodStart_key" ON "leave_grants"("employeeId", "leaveTypeId", "kind", "periodStart");

-- CreateIndex
CREATE INDEX "leave_requests_employeeId_startDate_idx" ON "leave_requests"("employeeId", "startDate");

-- CreateIndex
CREATE INDEX "leave_requests_status_startDate_idx" ON "leave_requests"("status", "startDate");

-- CreateIndex
CREATE INDEX "leave_requests_leaveTypeId_idx" ON "leave_requests"("leaveTypeId");

-- CreateIndex
CREATE UNIQUE INDEX "hr_attachments_fileId_key" ON "hr_attachments"("fileId");

-- CreateIndex
CREATE INDEX "hr_attachments_leaveRequestId_idx" ON "hr_attachments"("leaveRequestId");

-- CreateIndex
CREATE INDEX "hr_attachments_announcementId_idx" ON "hr_attachments"("announcementId");

-- CreateIndex
CREATE INDEX "_event_departments_B_index" ON "_event_departments"("B");

-- CreateIndex
CREATE INDEX "_event_employees_B_index" ON "_event_employees"("B");

-- CreateIndex
CREATE INDEX "_announcement_departments_B_index" ON "_announcement_departments"("B");

-- CreateIndex
CREATE INDEX "_holiday_departments_B_index" ON "_holiday_departments"("B");

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_categoryId_fkey" FOREIGN KEY ("categoryId") REFERENCES "asset_categories"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assets" ADD CONSTRAINT "assets_holderId_fkey" FOREIGN KEY ("holderId") REFERENCES "employees"("userId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_moves" ADD CONSTRAINT "asset_moves_assetId_fkey" FOREIGN KEY ("assetId") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_moves" ADD CONSTRAINT "asset_moves_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_moves" ADD CONSTRAINT "asset_moves_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_marks" ADD CONSTRAINT "attendance_marks_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_events" ADD CONSTRAINT "company_events_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_rsvps" ADD CONSTRAINT "event_rsvps_eventId_fkey" FOREIGN KEY ("eventId") REFERENCES "company_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_rsvps" ADD CONSTRAINT "event_rsvps_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "announcement_receipts_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_receipts" ADD CONSTRAINT "announcement_receipts_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grants" ADD CONSTRAINT "leave_grants_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_grants" ADD CONSTRAINT "leave_grants_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leaveTypeId_fkey" FOREIGN KEY ("leaveTypeId") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attachments" ADD CONSTRAINT "hr_attachments_leaveRequestId_fkey" FOREIGN KEY ("leaveRequestId") REFERENCES "leave_requests"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attachments" ADD CONSTRAINT "hr_attachments_announcementId_fkey" FOREIGN KEY ("announcementId") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hr_attachments" ADD CONSTRAINT "hr_attachments_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_event_departments" ADD CONSTRAINT "_event_departments_A_fkey" FOREIGN KEY ("A") REFERENCES "company_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_event_departments" ADD CONSTRAINT "_event_departments_B_fkey" FOREIGN KEY ("B") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_event_employees" ADD CONSTRAINT "_event_employees_A_fkey" FOREIGN KEY ("A") REFERENCES "company_events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_event_employees" ADD CONSTRAINT "_event_employees_B_fkey" FOREIGN KEY ("B") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_announcement_departments" ADD CONSTRAINT "_announcement_departments_A_fkey" FOREIGN KEY ("A") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_announcement_departments" ADD CONSTRAINT "_announcement_departments_B_fkey" FOREIGN KEY ("B") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_holiday_departments" ADD CONSTRAINT "_holiday_departments_A_fkey" FOREIGN KEY ("A") REFERENCES "departments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_holiday_departments" ADD CONSTRAINT "_holiday_departments_B_fkey" FOREIGN KEY ("B") REFERENCES "holidays"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Checks
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_days" CHECK ("days" >= 0);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_dates" CHECK ("endDate" >= "startDate" AND "days" > 0);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_times" CHECK (("duration" = 'HOURS') = ("startTime" IS NOT NULL) AND ("startTime" IS NULL) = ("endTime" IS NULL));
ALTER TABLE "hr_attachments" ADD CONSTRAINT "hr_attachments_owner" CHECK (num_nonnulls("leaveRequestId", "announcementId") = 1);
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_dates" CHECK ("endDate" >= "startDate");
ALTER TABLE "company_events" ADD CONSTRAINT "company_events_times" CHECK ("endsAt" >= "startsAt" AND ("capacity" IS NULL OR "capacity" > 0));
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_dates" CHECK ("expiryDate" IS NULL OR "expiryDate" >= "publishDate");
ALTER TABLE "assets" ADD CONSTRAINT "assets_holder" CHECK (("status" = 'ASSIGNED') = ("holderId" IS NOT NULL));
