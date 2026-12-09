-- CreateTable
CREATE TABLE "price_ranges" (
    "id" TEXT NOT NULL,
    "label" VARCHAR(100) NOT NULL,
    "minPrice" DECIMAL(15,4) NOT NULL,
    "maxPrice" DECIMAL(15,4),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "price_ranges_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "price_ranges_isActive_sortOrder_idx" ON "price_ranges"("isActive", "sortOrder");

