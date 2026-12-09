-- CreateEnum
CREATE TYPE "HeroPlacement" AS ENUM ('HOME_HERO');

-- CreateEnum
CREATE TYPE "HeroCampaignStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'SCHEDULED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "HeroVariant" AS ENUM ('A', 'B', 'NONE');

-- CreateEnum
CREATE TYPE "HeroEventType" AS ENUM ('IMPRESSION', 'CTA_CLICK', 'HOTSPOT_CLICK', 'COUPON_CLICK');

-- CreateTable
CREATE TABLE "hero_campaigns" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "placement" "HeroPlacement" NOT NULL DEFAULT 'HOME_HERO',
    "status" "HeroCampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "schemaVersion" INTEGER NOT NULL,
    "draft" JSONB NOT NULL,
    "published" JSONB,
    "publishedAt" TIMESTAMP(3),
    "startsAt" TIMESTAMP(3),
    "endsAt" TIMESTAMP(3),
    "templateId" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdById" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hero_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hero_snapshots" (
    "id" TEXT NOT NULL,
    "campaignId" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "schemaVersion" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "hero_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hero_templates" (
    "id" TEXT NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500) NOT NULL DEFAULT '',
    "thumbnailUrl" VARCHAR(2048),
    "schemaVersion" INTEGER NOT NULL,
    "content" JSONB NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "hero_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hero_experiments" (
    "id" TEXT NOT NULL,
    "placement" "HeroPlacement" NOT NULL,
    "campaignAId" TEXT NOT NULL,
    "campaignBId" TEXT NOT NULL,
    "splitA" INTEGER NOT NULL DEFAULT 50,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "stoppedAt" TIMESTAMP(3),

    CONSTRAINT "hero_experiments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "hero_stats" (
    "campaignId" TEXT NOT NULL,
    "variant" "HeroVariant" NOT NULL,
    "day" DATE NOT NULL,
    "event" "HeroEventType" NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "hero_stats_pkey" PRIMARY KEY ("campaignId","variant","day","event")
);

-- CreateIndex
CREATE INDEX "hero_campaigns_placement_status_idx" ON "hero_campaigns"("placement", "status");

-- CreateIndex
CREATE INDEX "hero_snapshots_campaignId_createdAt_idx" ON "hero_snapshots"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "hero_experiments_placement_stoppedAt_idx" ON "hero_experiments"("placement", "stoppedAt");

-- AddForeignKey
ALTER TABLE "hero_campaigns" ADD CONSTRAINT "hero_campaigns_templateId_fkey" FOREIGN KEY ("templateId") REFERENCES "hero_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_campaigns" ADD CONSTRAINT "hero_campaigns_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_campaigns" ADD CONSTRAINT "hero_campaigns_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_snapshots" ADD CONSTRAINT "hero_snapshots_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "hero_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_snapshots" ADD CONSTRAINT "hero_snapshots_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_experiments" ADD CONSTRAINT "hero_experiments_campaignAId_fkey" FOREIGN KEY ("campaignAId") REFERENCES "hero_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_experiments" ADD CONSTRAINT "hero_experiments_campaignBId_fkey" FOREIGN KEY ("campaignBId") REFERENCES "hero_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hero_stats" ADD CONSTRAINT "hero_stats_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "hero_campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- At most one running A/B test per placement.
CREATE UNIQUE INDEX "hero_experiments_one_running" ON "hero_experiments"("placement") WHERE "stoppedAt" IS NULL;
