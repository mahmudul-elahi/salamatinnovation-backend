-- AlterTable
ALTER TABLE "users" ADD COLUMN     "photoFileId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "users_photoFileId_key" ON "users"("photoFileId");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_photoFileId_fkey" FOREIGN KEY ("photoFileId") REFERENCES "files"("id") ON DELETE SET NULL ON UPDATE CASCADE;

