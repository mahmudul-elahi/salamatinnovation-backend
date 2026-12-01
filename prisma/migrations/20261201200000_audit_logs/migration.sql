-- One audit log for the whole app replaces the employee-only history.

-- CreateEnum
CREATE TYPE "AuditAction" AS ENUM ('CREATED', 'UPDATED', 'DELETED', 'RESTORED', 'PASSWORD_CHANGED', 'PASSWORD_RESET', 'PASSKEY_ADDED', 'PASSKEY_REMOVED', 'INVITE_SENT');

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" TEXT NOT NULL,
    "entityType" TEXT NOT NULL,
    "entityId" TEXT NOT NULL,
    "entityLabel" TEXT,
    "action" "AuditAction" NOT NULL,
    "changes" JSONB NOT NULL DEFAULT '[]',
    "requiredPermission" TEXT,
    "actorId" TEXT,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "audit_logs_entityType_entityId_createdAt_idx" ON "audit_logs"("entityType", "entityId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_actorId_createdAt_idx" ON "audit_logs"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "audit_logs_createdAt_idx" ON "audit_logs"("createdAt");

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: the employee history had one row per changed field. Rows written by
-- one action share employee, action, author and timestamp; they become one
-- audit entry. Salary changes become their own entries, visible only with
-- salaries:read.
INSERT INTO "audit_logs" ("id", "entityType", "entityId", "entityLabel", "action", "changes", "requiredPermission", "actorId", "createdAt")
SELECT
    gen_random_uuid()::text,
    'Employee',
    h."employeeId",
    'EMP-' || LPAD(e."employeeNo"::text, 4, '0') || ' ' || u."name",
    h."action"::text::"AuditAction",
    COALESCE(
        jsonb_agg(
            jsonb_build_object('field', h."field", 'oldValue', h."oldValue", 'newValue', h."newValue")
            ORDER BY h."field"
        ) FILTER (WHERE h."field" IS NOT NULL),
        '[]'::jsonb
    ),
    CASE WHEN h."field" = 'salary' THEN 'salaries:read' END,
    h."changedById",
    h."createdAt"
FROM "employee_history" h
JOIN "employees" e ON e."userId" = h."employeeId"
JOIN "users" u ON u."id" = h."employeeId"
GROUP BY h."employeeId", e."employeeNo", u."name", h."action", h."changedById", h."createdAt",
    (h."field" = 'salary');

-- DropTable
DROP TABLE "employee_history";

-- DropEnum
DROP TYPE "EmployeeHistoryAction";
