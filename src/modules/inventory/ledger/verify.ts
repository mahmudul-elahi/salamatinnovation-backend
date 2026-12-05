import type { Prisma } from '@prisma/client';

/** A level that is not the sum of its movements. */
export interface LevelDifference {
  branchId: string;
  variantId: string;
  levelQuantity: number;
  movedQuantity: number;
  levelValue: string;
  movedValue: string;
}

/** A serial product whose count is not its units in stock. */
export interface SerialDifference {
  branchId: string;
  variantId: string;
  levelQuantity: number;
  unitsInStock: number;
}

export interface StockCheck {
  levels: LevelDifference[];
  serials: SerialDifference[];
}

/**
 * Checks the stock against its history (Laravel stock:recalculate, which
 * rebuilt the counts; here they should never differ): each level is the
 * sum of its movements, in units and value, and each serial product's
 * count is its units in stock there.
 */
export async function checkStock(
  db: Prisma.TransactionClient,
): Promise<StockCheck> {
  const levels = await db.$queryRaw<LevelDifference[]>`
    WITH m AS (
      SELECT "branchId", "variantId", SUM("quantity")::int AS q, SUM("value") AS v
      FROM "stock_movements" GROUP BY "branchId", "variantId"
    )
    SELECT COALESCE(l."branchId", m."branchId") AS "branchId",
           COALESCE(l."variantId", m."variantId") AS "variantId",
           COALESCE(l."quantity", 0) AS "levelQuantity",
           COALESCE(m.q, 0) AS "movedQuantity",
           COALESCE(l."value", 0)::text AS "levelValue",
           COALESCE(m.v, 0)::text AS "movedValue"
    FROM "stock_levels" l
    FULL JOIN m ON m."branchId" = l."branchId" AND m."variantId" = l."variantId"
    WHERE COALESCE(l."quantity", 0) <> COALESCE(m.q, 0)
       OR COALESCE(l."value", 0) <> COALESCE(m.v, 0)
    ORDER BY 1, 2
    LIMIT 500`;
  const serials = await db.$queryRaw<SerialDifference[]>`
    WITH s AS (
      SELECT "branchId", "variantId", COUNT(*)::int AS c
      FROM "serial_units" WHERE "status" = 'IN_STOCK' GROUP BY "branchId", "variantId"
    ),
    l AS (
      SELECT l."branchId", l."variantId", l."quantity"
      FROM "stock_levels" l
      JOIN "product_variants" v ON v."id" = l."variantId"
      JOIN "products" p ON p."id" = v."productId"
      WHERE p."tracking" = 'SERIAL'
    )
    SELECT COALESCE(l."branchId", s."branchId") AS "branchId",
           COALESCE(l."variantId", s."variantId") AS "variantId",
           COALESCE(l."quantity", 0) AS "levelQuantity",
           COALESCE(s.c, 0) AS "unitsInStock"
    FROM l FULL JOIN s ON s."branchId" = l."branchId" AND s."variantId" = l."variantId"
    WHERE COALESCE(l."quantity", 0) <> COALESCE(s.c, 0)
    ORDER BY 1, 2
    LIMIT 500`;
  return {
    levels: levels.map((row) => ({
      ...row,
      levelQuantity: Number(row.levelQuantity),
      movedQuantity: Number(row.movedQuantity),
    })),
    serials: serials.map((row) => ({
      ...row,
      levelQuantity: Number(row.levelQuantity),
      unitsInStock: Number(row.unitsInStock),
    })),
  };
}
