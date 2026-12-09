-- CreateTable
CREATE TABLE "legacy_id_map" (
    "entity" VARCHAR(60) NOT NULL,
    "legacyId" VARCHAR(60) NOT NULL,
    "newId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legacy_id_map_pkey" PRIMARY KEY ("entity","legacyId")
);

-- CreateIndex
CREATE INDEX "legacy_id_map_entity_newId_idx" ON "legacy_id_map"("entity", "newId");

