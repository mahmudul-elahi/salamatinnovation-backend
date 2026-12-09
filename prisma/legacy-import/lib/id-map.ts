import type { PrismaClient } from '@prisma/client';

/**
 * Laravel id → new id, per entity (usually the Laravel table name). Kept in
 * `legacy_id_map`, so foreign keys resolve and a second run skips rows it
 * already imported.
 */
export class IdMap {
  private readonly cache = new Map<string, Map<string, string>>();

  constructor(private readonly prisma: PrismaClient) {}

  /** Loads an entity's map once; later calls use the cache. */
  async of(entity: string): Promise<Map<string, string>> {
    let map = this.cache.get(entity);
    if (!map) {
      const rows = await this.prisma.legacyIdMap.findMany({
        where: { entity },
        select: { legacyId: true, newId: true },
      });
      map = new Map(rows.map((r) => [r.legacyId, r.newId]));
      this.cache.set(entity, map);
    }
    return map;
  }

  async get(
    entity: string,
    legacyId: number | string | null | undefined,
  ): Promise<string | null> {
    if (legacyId === null || legacyId === undefined) return null;
    return (await this.of(entity)).get(String(legacyId)) ?? null;
  }

  async set(
    entity: string,
    legacyId: number | string,
    newId: string,
  ): Promise<void> {
    await this.setMany(entity, [[legacyId, newId]]);
  }

  async setMany(
    entity: string,
    pairs: [number | string, string][],
  ): Promise<void> {
    if (pairs.length === 0) return;
    const map = await this.of(entity);
    await this.prisma.legacyIdMap.createMany({
      data: pairs.map(([legacyId, newId]) => ({
        entity,
        legacyId: String(legacyId),
        newId,
      })),
      skipDuplicates: true,
    });
    for (const [legacyId, newId] of pairs) map.set(String(legacyId), newId);
  }
}
