-- CreateTable
CREATE TABLE "seo_configs" (
    "storefrontId" TEXT NOT NULL,
    "site" JSONB NOT NULL,
    "social" JSONB NOT NULL,
    "robotsTxt" TEXT NOT NULL,
    "sitemapRules" JSONB NOT NULL,
    "updatedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "seo_configs_pkey" PRIMARY KEY ("storefrontId")
);

-- AddForeignKey
ALTER TABLE "seo_configs" ADD CONSTRAINT "seo_configs_storefrontId_fkey" FOREIGN KEY ("storefrontId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

