import { Injectable, NotFoundException } from '@nestjs/common';
import { OrderStatus, type Prisma, SaleItemKind } from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { LoyaltyDto } from '../dto/loyalty.dto.js';
import { earnedPoints, nextTier, tierFor } from '../loyalty-math.js';
import { EliteTiersService } from './elite-tiers.service.js';

type Tx = Prisma.TransactionClient;

/**
 * The elite programme (Laravel PointService): a delivered online order
 * gives the points of its lines. Goods that come back take theirs back.
 */
@Injectable()
export class LoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tiers: EliteTiersService,
  ) {}

  /**
   * Brings an order's points in line with what it is now. Call it after
   * any change to its status, its sales or their returns; doing so twice
   * changes nothing.
   */
  async sync(tx: Tx, orderId: string | null): Promise<void> {
    if (!orderId) return;
    const { customerId } = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: { customerId: true },
    });
    // Two changes at once: the second sees what the first saved.
    await tx.$queryRaw`SELECT id FROM contacts WHERE id = ${customerId} FOR NO KEY UPDATE`;
    const order = await tx.order.findUniqueOrThrow({
      where: { id: orderId },
      select: {
        status: true,
        items: {
          select: {
            variantId: true,
            quantity: true,
            purchasePoint: true,
            preOwned: { select: { serialUnitId: true } },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
    });
    const points =
      order.status === OrderStatus.COMPLETE
        ? await this.worth(tx, orderId, order.items)
        : 0;
    const { _sum } = await tx.loyaltyEntry.aggregate({
      where: { orderId },
      _sum: { points: true },
    });
    const change = points - (_sum.points ?? 0);
    if (change === 0) return;
    const { loyaltyPoints: balance } = await tx.contact.update({
      where: { id: customerId },
      data: { loyaltyPoints: { increment: change } },
      select: { loyaltyPoints: true },
    });
    const tiers = await tx.eliteTier.findMany();
    const tier = tierFor(tiers, balance);
    const reached =
      change > 0 && tier && tier.id !== tierFor(tiers, balance - change)?.id;
    await tx.loyaltyEntry.create({
      data: {
        contactId: customerId,
        orderId,
        points: change,
        balanceAfter: balance,
        tierReached: reached ? tier.name : null,
        note: change > 0 ? 'Order delivered' : 'Goods returned',
      },
    });
  }

  private async worth(
    tx: Tx,
    orderId: string,
    items: {
      variantId: string;
      quantity: number;
      purchasePoint: number;
      preOwned: { serialUnitId: string } | null;
    }[],
  ): Promise<number> {
    const sold = await tx.saleItem.findMany({
      where: {
        sale: { orderId, deletedAt: null },
        kind: { notIn: [SaleItemKind.TRADE_IN, SaleItemKind.GIFT] },
      },
      select: {
        variantId: true,
        serialUnitId: true,
        quantity: true,
        returnedQty: true,
      },
    });
    const devices = new Set(
      items.flatMap((i) => i.preOwned?.serialUnitId ?? []),
    );
    const kept = new Map<string, number>();
    for (const { variantId, serialUnitId, quantity, returnedQty } of sold) {
      const key =
        serialUnitId && devices.has(serialUnitId) ? serialUnitId : variantId;
      kept.set(key, (kept.get(key) ?? 0) + quantity - returnedQty);
    }
    return earnedPoints(
      items.map((item) => ({
        key: item.preOwned?.serialUnitId ?? item.variantId,
        quantity: item.quantity,
        points: item.purchasePoint,
      })),
      kept,
    );
  }

  /**
   * A signed-in customer has the points of the account's own orders, as its
   * phone number, which the contact is matched by, is not confirmed. Null:
   * nobody in particular.
   */
  async points(who: {
    accountId?: string | null;
    contactId?: string | null;
  }): Promise<number | null> {
    if (who.accountId) {
      const { _sum } = await this.prisma.loyaltyEntry.aggregate({
        where: { order: { accountId: who.accountId } },
        _sum: { points: true },
      });
      return _sum.points ?? 0;
    }
    if (!who.contactId) return null;
    const contact = await this.prisma.contact.findUnique({
      where: { id: who.contactId },
      select: { loyaltyPoints: true },
    });
    return contact?.loyaltyPoints ?? null;
  }

  async history(
    who: { accountId: string } | { contactId: string },
    query: PaginationDto,
  ): Promise<LoyaltyDto> {
    const own = 'accountId' in who;
    const where: Prisma.LoyaltyEntryWhereInput = own
      ? { order: { accountId: who.accountId } }
      : { contactId: who.contactId };
    const [points, tiers, rows, total] = await Promise.all([
      this.points(who),
      this.tiers.list(),
      this.prisma.loyaltyEntry.findMany({
        where,
        include: { order: { select: { number: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.loyaltyEntry.count({ where }),
    ]);
    if (points === null) throw new NotFoundException('Contact not found.');
    return {
      points,
      tier: tierFor(tiers, points),
      nextTier: nextTier(tiers, points),
      ...createPaginatedResult(
        rows.map((row) => ({
          id: row.id,
          points: row.points,
          orderNumber: row.order?.number ?? null,
          note: row.note,
          // Worked out from every order of the contact, not the account's.
          tierReached: own ? null : row.tierReached,
          createdAt: row.createdAt,
        })),
        total,
        query.page,
        query.limit,
      ),
    };
  }
}
