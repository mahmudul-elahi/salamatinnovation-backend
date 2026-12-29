-- AlterTable
ALTER TABLE "break_times" ADD COLUMN     "endTime" TIME(0),
ADD COLUMN     "startTime" TIME(0);

-- AlterTable
ALTER TABLE "holidays" ADD COLUMN     "payMultiplier" DECIMAL(4,2) NOT NULL DEFAULT 2;

-- AlterTable
ALTER TABLE "pages" ADD COLUMN     "createdById" TEXT;

-- AlterTable
ALTER TABLE "pre_owned" ADD COLUMN     "createdById" TEXT,
ADD COLUMN     "soldByHand" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "work_shifts" ADD COLUMN     "code" VARCHAR(50),
ADD COLUMN     "fullDayHours" DECIMAL(4,2),
ADD COLUMN     "graceMinutes" INTEGER,
ADD COLUMN     "halfDayHours" DECIMAL(4,2);

-- CreateTable
CREATE TABLE "payment_corrections" (
    "id" TEXT NOT NULL,
    "branchId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "documentType" VARCHAR(40) NOT NULL,
    "documentId" TEXT NOT NULL,
    "documentNumber" VARCHAR(40) NOT NULL,
    "date" DATE NOT NULL,
    "oldPaymentId" TEXT,
    "oldMethodId" TEXT,
    "oldPaidAmount" DECIMAL(15,4) NOT NULL,
    "newMethodId" TEXT,
    "newPaidAmount" DECIMAL(15,4) NOT NULL,
    "reason" VARCHAR(1000),
    "needsApproval" BOOLEAN NOT NULL,
    "status" "ReviewStatus" NOT NULL DEFAULT 'PENDING',
    "requestedById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "comment" VARCHAR(1000),
    "bookedOn" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payment_corrections_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "payment_corrections_branchId_status_createdAt_idx" ON "payment_corrections"("branchId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "payment_corrections_documentType_documentId_idx" ON "payment_corrections"("documentType", "documentId");

-- CreateIndex
CREATE INDEX "payment_corrections_targetId_status_idx" ON "payment_corrections"("targetId", "status");

-- CreateIndex
CREATE INDEX "payment_corrections_requestedById_idx" ON "payment_corrections"("requestedById");

-- CreateIndex
CREATE UNIQUE INDEX "work_shifts_code_key" ON "work_shifts"("code");

-- AddForeignKey
ALTER TABLE "payment_corrections" ADD CONSTRAINT "payment_corrections_branchId_fkey" FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_corrections" ADD CONSTRAINT "payment_corrections_oldMethodId_fkey" FOREIGN KEY ("oldMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_corrections" ADD CONSTRAINT "payment_corrections_newMethodId_fkey" FOREIGN KEY ("newMethodId") REFERENCES "payment_methods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_corrections" ADD CONSTRAINT "payment_corrections_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_corrections" ADD CONSTRAINT "payment_corrections_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pages" ADD CONSTRAINT "pages_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pre_owned" ADD CONSTRAINT "pre_owned_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

