import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Prisma } from '@prisma/client';
import { AuditService } from '../../audit/audit.service.js';
import { INVENTORY_SETTINGS } from '../../settings/definitions/inventory.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import { InventoryEvent, type StockChangedEvent } from '../inventory.events.js';
import {
  type LedgerSource,
  type PostResult,
  postStock,
  type StockEntry,
} from './ledger.js';

/**
 * The way every module changes stock (transfers and adjustments here;
 * purchases, sales and returns in later steps): `post()` inside the
 * document's transaction, then `announce()` once it is committed.
 */
@Injectable()
export class InventoryLedger {
  constructor(
    private readonly settings: SettingsService,
    private readonly events: EventEmitter2,
    private readonly audit: AuditService,
  ) {}

  /** Posts the entries under the inventory settings (see `postStock`). */
  async post(
    tx: Prisma.TransactionClient,
    source: LedgerSource,
    entries: readonly StockEntry[],
  ): Promise<PostResult> {
    const { allowNegativeStock, lowStockThreshold } = await this.settings.get(
      INVENTORY_SETTINGS,
      {},
      tx,
    );
    const posted = await postStock(tx, source, entries, { allowNegativeStock });
    const low = new Map<string, string[]>();
    for (const { branchId, variantId, before, after } of posted.counts) {
      if (before <= lowStockThreshold || after > lowStockThreshold) continue;
      low.set(branchId, [...(low.get(branchId) ?? []), variantId]);
    }
    for (const [branchId, variantIds] of low) {
      await this.audit.addWebhookEvent(
        'inventory.low_stock',
        { branchId, variantIds, threshold: lowStockThreshold },
        tx,
      );
    }
    return posted;
  }

  /** Tells the app what changed; call after the transaction commits. */
  announce(touched: PostResult['touched']): void {
    for (const [branchId, variantIds] of touched) {
      const event: StockChangedEvent = {
        branchId,
        variantIds: [...variantIds],
      };
      this.events.emit(InventoryEvent.StockChanged, event);
    }
  }
}
