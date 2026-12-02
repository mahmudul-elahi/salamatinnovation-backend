-- Step 06: account kind (staff/director), title and time zone on users;
-- employee personal details, addresses, emergency contacts, documents and
-- dated job history. Existing employees get their current department,
-- designation, status and salary as job history starting on their joining
-- date.
-- CreateEnum
CREATE TYPE "UserKind" AS ENUM ('STAFF', 'DIRECTOR');

-- CreateEnum
CREATE TYPE "AddressKind" AS ENUM ('PRESENT', 'PERMANENT');

-- CreateEnum
CREATE TYPE "JobHistoryType" AS ENUM ('DEPARTMENT', 'DESIGNATION', 'STATUS', 'SALARY');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "kind" "UserKind" NOT NULL DEFAULT 'STAFF',
ADD COLUMN     "timezone" TEXT,
ADD COLUMN     "title" TEXT;

-- CreateTable
CREATE TABLE "employee_personal" (
    "employeeId" TEXT NOT NULL,
    "dateOfBirth" DATE,
    "placeOfBirth" TEXT,
    "maritalStatus" TEXT,
    "religion" TEXT,
    "bloodGroup" TEXT,
    "nidNo" TEXT,
    "tinNo" TEXT,
    "jobLevel" TEXT,
    "phoneCountry" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_personal_pkey" PRIMARY KEY ("employeeId")
);

-- CreateTable
CREATE TABLE "employee_addresses" (
    "employeeId" TEXT NOT NULL,
    "kind" "AddressKind" NOT NULL,
    "address" TEXT NOT NULL,
    "area" TEXT,
    "district" TEXT,
    "country" TEXT,
    "postalCode" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_addresses_pkey" PRIMARY KEY ("employeeId","kind")
);

-- CreateTable
CREATE TABLE "employee_emergency_contacts" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relation" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "employee_emergency_contacts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_documents" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "fileKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_job_history" (
    "id" TEXT NOT NULL,
    "employeeId" TEXT NOT NULL,
    "type" "JobHistoryType" NOT NULL,
    "refId" TEXT,
    "label" TEXT,
    "amount" DECIMAL(15,4),
    "startDate" DATE NOT NULL,
    "endDate" DATE,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_job_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "employee_emergency_contacts_employeeId_idx" ON "employee_emergency_contacts"("employeeId");

-- CreateIndex
CREATE INDEX "employee_documents_employeeId_createdAt_idx" ON "employee_documents"("employeeId", "createdAt");

-- CreateIndex
CREATE INDEX "employee_job_history_employeeId_type_startDate_idx" ON "employee_job_history"("employeeId", "type", "startDate");

-- AddForeignKey
ALTER TABLE "employee_personal" ADD CONSTRAINT "employee_personal_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_addresses" ADD CONSTRAINT "employee_addresses_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_emergency_contacts" ADD CONSTRAINT "employee_emergency_contacts_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_documents" ADD CONSTRAINT "employee_documents_addedById_fkey" FOREIGN KEY ("addedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_job_history" ADD CONSTRAINT "employee_job_history_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_job_history" ADD CONSTRAINT "employee_job_history_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: one open job history row per type for every existing employee,
-- starting on the joining date, with today's names as labels.
INSERT INTO "employee_job_history" ("id", "employeeId", "type", "refId", "label", "startDate")
SELECT gen_random_uuid()::text, e."userId", 'DEPARTMENT', d."id", d."name", e."joiningDate"
FROM "employees" e JOIN "departments" d ON d."id" = e."departmentId";

INSERT INTO "employee_job_history" ("id", "employeeId", "type", "refId", "label", "startDate")
SELECT gen_random_uuid()::text, e."userId", 'DESIGNATION', d."id", d."name", e."joiningDate"
FROM "employees" e JOIN "designations" d ON d."id" = e."designationId";

INSERT INTO "employee_job_history" ("id", "employeeId", "type", "refId", "label", "startDate")
SELECT gen_random_uuid()::text, e."userId", 'STATUS', s."id", s."label", e."joiningDate"
FROM "employees" e JOIN "employee_statuses" s ON s."id" = e."statusId";

INSERT INTO "employee_job_history" ("id", "employeeId", "type", "amount", "startDate")
SELECT gen_random_uuid()::text, e."userId", 'SALARY', e."salary", e."joiningDate"
FROM "employees" e WHERE e."salary" IS NOT NULL;
