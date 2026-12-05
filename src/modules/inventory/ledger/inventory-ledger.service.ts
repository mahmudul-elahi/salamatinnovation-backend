import { Injectable } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { Prisma } from '@prisma/client';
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
  ) {}

  /** Posts the entries under the inventory settings (see `postStock`). */
  async post(
    tx: Prisma.TransactionClient,
    source: LedgerSource,
    entries: readonly StockEntry[],
  ): Promise<PostResult> {
    const { allowNegativeStock } = await this.settings.get(
      INVENTORY_SETTINGS,
      {},
      tx,
    );
    return postStock(tx, source, entries, { allowNegativeStock });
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
