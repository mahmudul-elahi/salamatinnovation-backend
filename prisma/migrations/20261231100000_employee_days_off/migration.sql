-- CreateTable
CREATE TABLE "employee_days_off" (
    "employeeId" TEXT NOT NULL,
    "startDate" DATE NOT NULL,
    "followsShift" BOOLEAN NOT NULL DEFAULT false,
    "weekendDays" "Weekday"[] DEFAULT ARRAY[]::"Weekday"[],
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_days_off_pkey" PRIMARY KEY ("employeeId","startDate")
);

-- AddForeignKey
ALTER TABLE "employee_days_off" ADD CONSTRAINT "employee_days_off_employeeId_fkey" FOREIGN KEY ("employeeId") REFERENCES "employees"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_days_off" ADD CONSTRAINT "employee_days_off_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
