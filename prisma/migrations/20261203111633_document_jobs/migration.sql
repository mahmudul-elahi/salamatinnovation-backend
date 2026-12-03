-- CreateEnum
CREATE TYPE "DocumentFormat" AS ENUM ('PDF', 'XLSX', 'CSV');

-- CreateEnum
CREATE TYPE "DocumentJobStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED');

-- AlterEnum
ALTER TYPE "FilePurpose" ADD VALUE 'EXPORT';

-- CreateTable
CREATE TABLE "document_jobs" (
    "id" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "format" "DocumentFormat" NOT NULL,
    "params" JSONB NOT NULL,
    "status" "DocumentJobStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "fileId" TEXT,
    "error" TEXT,
    "requestedById" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_jobs_fileId_key" ON "document_jobs"("fileId");

-- CreateIndex
CREATE INDEX "document_jobs_requestedById_createdAt_idx" ON "document_jobs"("requestedById", "createdAt");

-- CreateIndex
CREATE INDEX "document_jobs_status_expiresAt_idx" ON "document_jobs"("status", "expiresAt");

-- AddForeignKey
ALTER TABLE "document_jobs" ADD CONSTRAINT "document_jobs_fileId_fkey" FOREIGN KEY ("fileId") REFERENCES "files"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_jobs" ADD CONSTRAINT "document_jobs_requestedById_fkey" FOREIGN KEY ("requestedById") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
