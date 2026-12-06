import { Injectable } from '@nestjs/common';
import {
  DocPaymentStatus,
  PaymentDirection,
  type Prisma,
} from '@prisma/client';
import type { Decimal } from 'decimal.js';
import type { OpenDocument } from '../ledger/allocation.js';

type Tx = Prisma.TransactionClient;

/**
 * Which documents a payment settles: money received pays what customers
 * owe (receivable documents such as sales), money sent pays what we owe
 * (payable documents such as purchases).
 */
export type SettlementSide = 'RECEIVABLE' | 'PAYABLE';

export const sideOf = (direction: PaymentDirection): SettlementSide =>
  direction === PaymentDirection.IN ? 'RECEIVABLE' : 'PAYABLE';

/**
 * A kind of document payments can settle. The module that owns it (sales in
 * step 18, purchases in step 17, expenses in step 16) registers it in
 * `onModuleInit`; payments then find, lock and update its documents through
 * it, and never read its tables.
 *
 * Locks: a payment first takes the contact's lock in the branch
 * (`lockContact`), then the documents' rows. Code that changes a document's
 * paid amount elsewhere takes the same locks in the same order.
 */
export interface SettlementSource {
  /** Stored on allocations, e.g. "SALE". */
  type: string;
  side: SettlementSide;
  /** For messages, e.g. "sale". */
  label: string;
  /**
   * The contact's documents in the branch that are not fully paid, locked
   * (SELECT … FOR UPDATE) until the transaction ends.
   */
  lockOpen(
    tx: Tx,
    contactId: string,
    branchId: string,
  ): Promise<OpenDocument[]>;
  /** These documents, locked; missing ones are left out. */
  lock(tx: Tx, ids: string[]): Promise<OpenDocument[]>;
  /** Saves what is paid now and the status that follows from it. */
  setPaid(
    tx: Tx,
    id: string,
    paid: Decimal,
    status: DocPaymentStatus,
  ): Promise<void>;
}

/** Due, partly paid or paid, from what is paid (Laravel's rule). */
export function paymentStatusFor(
  total: Decimal,
  paid: Decimal,
): DocPaymentStatus {
  if (paid.lte(0)) return DocPaymentStatus.DUE;
  if (paid.gte(total)) return DocPaymentStatus.PAID;
  return DocPaymentStatus.PARTIALLY_PAID;
}

@Injectable()
export class SettlementRegistry {
  private readonly sources = new Map<string, SettlementSource>();

  register(...sources: SettlementSource[]): void {
    for (const source of sources) {
      if (this.sources.has(source.type)) {
        throw new Error(
          `Settlement source "${source.type}" is registered twice`,
        );
      }
      this.sources.set(source.type, source);
    }
  }

  /** Removes one (tests register stand-ins). */
  unregister(type: string): void {
    this.sources.delete(type);
  }

  get(type: string): SettlementSource | undefined {
    return this.sources.get(type);
  }

  forSide(side: SettlementSide): SettlementSource[] {
    return [...this.sources.values()]
      .filter((s) => s.side === side)
      .sort((a, b) => a.type.localeCompare(b.type));
  }
}
