import { ConflictException, Injectable } from '@nestjs/common';
import { type Prisma, StockReason, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { JournalSource } from '../accounting/ledger/journal-sources.js';
import { credit, debit } from '../accounting/ledger/posting-rules.js';
import { PostingService } from '../accounting/ledger/posting.service.js';
import { InventoryLedger } from '../inventory/ledger/inventory-ledger.service.js';

type Tx = Prisma.TransactionClient;

/** Settlement type of sales, and the source of their stock movements. */
export const SALE_SOURCE = 'SALE';

const LOCK = 'sale-backorders';

/**
 * Units sold before they were bought (Laravel sale_product_temps). When a
 * purchase brings one in, it goes straight to the customer and the sale
 * gets its cost.
 *
 * Purchases share one lock and a sale with back-orders takes it alone, so
 * a serial is never sold ahead while it is being bought.
 */
@Injectable()
export class BackordersService {
  constructor(
    private readonly ledger: InventoryLedger,
    private readonly posting: PostingService,
  ) {}

  /** For a sale about to add back-orders. */
  async lockAlone(tx: Tx): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${LOCK}, 0))::text`;
  }

  /**
   * For goods about to come in: locks the sales waiting for them. They must
   * come into the branch that sold them, as the variant sold.
   */
  async lock(
    tx: Tx,
    branchId: string,
    lines: readonly { variantId: string; serial: string | null }[],
  ): Promise<void> {
    const variants = new Map(
      lines.flatMap((l) => (l.serial ? [[l.serial, l.variantId]] : [])),
    );
    if (variants.size === 0) return;
    await tx.$queryRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${LOCK}, 0))::text`;
    const waiting = await tx.saleItem.findMany({
      where: { pendingSerial: { in: [...variants.keys()] } },
      select: {
        pendingSerial: true,
        variantId: true,
        variant: { select: { sku: true } },
        sale: {
          select: {
            id: true,
            number: true,
            branchId: true,
            branch: { select: { name: true } },
          },
        },
      },
    });
    for (const { pendingSerial, variantId, variant, sale } of waiting) {
      if (sale.branchId !== branchId) {
        throw new ConflictException(
          `Serial ${pendingSerial} was sold ahead by ${sale.branch.name} (${sale.number}); it must come into that branch.`,
        );
      }
      if (variants.get(pendingSerial!) !== variantId) {
        throw new ConflictException(
          `Serial ${pendingSerial} was sold ahead as ${variant.sku} (${sale.number}), not as this item.`,
        );
      }
    }
    if (waiting.length > 0) {
      await tx.$queryRaw`
        SELECT id FROM sales WHERE id = ANY(${waiting.map((w) => w.sale.id)}::text[])
        ORDER BY id FOR UPDATE`;
    }
  }

  /** Hands units just received to the sales waiting for them. */
  async complete(
    tx: Tx,
    userId: string | null,
    receipt: { branchId: string; date: Date },
    serials: string[],
  ): Promise<void> {
    if (serials.length === 0) return;
    const waiting = await tx.saleItem.findMany({
      where: { pendingSerial: { in: serials } },
      include: { sale: { select: { number: true, date: true } } },
      orderBy: { id: 'asc' },
    });
    if (waiting.length === 0) return;
    const units = new Map(
      (
        await tx.serialUnit.findMany({
          where: { serial: { in: waiting.map((w) => w.pendingSerial!) } },
          select: { id: true, serial: true },
        })
      ).map((u) => [u.serial, u.id]),
    );
    for (const { sale, ...item } of waiting) {
      const serialUnitId = units.get(item.pendingSerial!)!;
      const { costs } = await this.ledger.post(
        tx,
        {
          type: SALE_SOURCE,
          id: item.saleId,
          userId,
          details: { number: sale.number },
        },
        [
          {
            kind: 'out',
            branchId: receipt.branchId,
            variantId: item.variantId,
            reason: StockReason.SALE,
            quantity: 1,
            serialUnitIds: [serialUnitId],
            sourceLineId: item.id,
          },
        ],
      );
      const [cost] = costs;
      const entry = cost.gt(0)
        ? await this.posting.post(tx, {
            branchId: receipt.branchId,
            date: receipt.date > sale.date ? receipt.date : sale.date,
            sourceType: JournalSource.SaleCost,
            sourceId: item.saleId,
            reference: sale.number,
            memo: `Cost of ${item.pendingSerial}`,
            userId,
            lines: costLines(cost),
          })
        : null;
      await tx.saleItem.update({
        where: { id: item.id },
        data: {
          serialUnitId,
          pendingSerial: null,
          cost: cost.toFixed(4),
          costEntryId: entry?.id ?? null,
        },
      });
      await tx.sale.update({
        where: { id: item.saleId },
        data: { costTotal: { increment: cost.toFixed(4) } },
      });
    }
  }
}

/** Goods that left to a customer: Dr Cost of goods sold / Cr Inventory. */
export const costLines = (cost: Decimal) => [
  debit({ system: SystemAccount.COST_OF_GOODS_SOLD }, cost),
  credit({ system: SystemAccount.INVENTORY }, cost),
];
