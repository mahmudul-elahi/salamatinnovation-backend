import type { Prisma } from '@prisma/client';
import { variantName } from './catalog-text.js';

/**
 * Recomputes the stored names of these variants from their values, e.g.
 * after a value was renamed or the product's attribute order changed.
 */
export async function refreshVariantNames(
  tx: Prisma.TransactionClient,
  variantIds: readonly string[],
): Promise<void> {
  if (variantIds.length === 0) return;
  const variants = await tx.productVariant.findMany({
    where: { id: { in: [...variantIds] } },
    select: {
      id: true,
      name: true,
      product: {
        select: {
          attributes: {
            select: { attributeId: true },
            orderBy: { sortOrder: 'asc' },
          },
        },
      },
      values: {
        select: {
          attributeValue: { select: { attributeId: true, value: true } },
        },
      },
    },
  });
  for (const variant of variants) {
    const name = variantName(
      variant.values.map((v) => v.attributeValue),
      variant.product.attributes.map((a) => a.attributeId),
    );
    if (name !== variant.name) {
      await tx.productVariant.update({
        where: { id: variant.id },
        data: { name },
      });
    }
  }
}
