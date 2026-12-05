import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Says which of these variants have history that keeps them from being
 * deleted, and why, e.g. "has serial numbers" (step 14) or "is on sales"
 * (step 18). Variants not in the map are free to delete.
 */
export type VariantUsageCheck = (
  variantIds: readonly string[],
  tx: Prisma.TransactionClient,
) => Promise<Map<string, string>>;

/**
 * Laravel ensureVariantsDeletable: before a variant is deleted, every module
 * that points at variants is asked. They register on start-up, so the
 * catalog depends on none of them. The database's foreign keys refuse the
 * delete anyway; this gives the reason.
 */
@Injectable()
export class VariantUsageRegistry {
  private readonly checks: VariantUsageCheck[] = [];

  register(check: VariantUsageCheck): void {
    this.checks.push(check);
  }

  /** Variant ID to the first reason it cannot be deleted. */
  async inUse(
    variantIds: readonly string[],
    tx: Prisma.TransactionClient,
  ): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    if (variantIds.length === 0) return found;
    for (const check of this.checks) {
      for (const [id, reason] of await check(variantIds, tx)) {
        if (!found.has(id)) found.set(id, reason);
      }
    }
    return found;
  }
}
