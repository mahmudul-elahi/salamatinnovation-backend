import { Injectable, type OnModuleInit } from '@nestjs/common';
import { VariantUsageRegistry } from '../../catalog/variant-usage.registry.js';

/** Variants with stock history or serial numbers stay (catalog edits). */
@Injectable()
export class InventoryUsage implements OnModuleInit {
  constructor(private readonly variantUsage: VariantUsageRegistry) {}

  onModuleInit(): void {
    this.variantUsage.register(async (variantIds, tx) => {
      const ids = [...variantIds];
      const found = new Map<string, string>();
      const moved = await tx.stockMovement.groupBy({
        by: ['variantId'],
        where: { variantId: { in: ids } },
      });
      for (const row of moved) found.set(row.variantId, 'has stock history');
      const units = await tx.serialUnit.groupBy({
        by: ['variantId'],
        where: { variantId: { in: ids } },
      });
      for (const row of units) {
        if (!found.has(row.variantId))
          found.set(row.variantId, 'has serial numbers');
      }
      const drafts = await tx.stockTransferItem.groupBy({
        by: ['variantId'],
        where: { variantId: { in: ids } },
      });
      const adjustments = await tx.stockAdjustmentItem.groupBy({
        by: ['variantId'],
        where: { variantId: { in: ids } },
      });
      for (const row of [...drafts, ...adjustments]) {
        if (!found.has(row.variantId)) {
          found.set(row.variantId, 'is on a stock transfer or adjustment');
        }
      }
      return found;
    });
  }
}
