import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { OrderConfirmationOptionType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { VariantUsageRegistry } from '../catalog/variant-usage.registry.js';
import { ContactTimelineRegistry } from '../contacts/contact-timeline.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { STATUS_LABELS } from './order-status.js';

const TYPES = Object.values(OrderConfirmationOptionType);

/**
 * Orders in other places: the options picker, the contact timeline, and
 * variants that are on orders can't be deleted.
 */
@Injectable()
export class OrdersLinks implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookups: LookupRegistry,
    private readonly timeline: ContactTimelineRegistry,
    private readonly usage: VariantUsageRegistry,
  ) {}

  onModuleInit(): void {
    this.lookups.register({
      kind: 'order-confirmation-options',
      description: 'Choices on the order confirmation form',
      permission: 'order_confirmations:read',
      filters: { type: TYPES.join(', ') },
      find: async ({ search, limit, ids, filters }) => {
        const type = TYPES.find((t) => t === filters['type']);
        if (filters['type'] && !type) {
          throw new BadRequestException(
            `type must be one of ${TYPES.join(', ')}.`,
          );
        }
        const rows = await this.prisma.orderConfirmationOption.findMany({
          where: {
            type,
            ...(ids
              ? { id: { in: ids } }
              : {
                  isActive: true,
                  ...(search && {
                    name: { contains: search, mode: 'insensitive' as const },
                  }),
                }),
          },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          take: limit,
        });
        return rows.map((row) => ({
          id: row.id,
          label: row.name,
          color: row.color,
          type: row.type,
        }));
      },
    });

    // No amounts towards the balance: the sales an order becomes count.
    this.timeline.register({
      type: 'orders',
      description: 'Online and phone orders',
      permission: 'orders:read',
      events: async ({ contact, to }) => {
        const rows = await this.prisma.order.findMany({
          where: {
            customerId: contact.id,
            deletedAt: null,
            createdAt: { lte: to },
          },
          select: {
            id: true,
            number: true,
            source: true,
            status: true,
            grandTotal: true,
            createdAt: true,
          },
        });
        return rows.map((row) => ({
          id: row.id,
          at: row.createdAt,
          type: 'orders.order',
          title: `${row.source === 'STOREFRONT' ? 'Online order' : 'Phone order'}: ${STATUS_LABELS[row.status].toLowerCase()}`,
          reference: row.number,
          amount: row.grandTotal,
        }));
      },
    });

    this.usage.register(async (variantIds, tx) => {
      const ids = [...variantIds];
      const rows = await tx.orderItem.findMany({
        where: {
          OR: [{ variantId: { in: ids } }, { giftVariantId: { in: ids } }],
        },
        select: { variantId: true, giftVariantId: true },
      });
      return new Map(
        rows
          .flatMap((row) => [row.variantId, row.giftVariantId ?? []].flat())
          .filter((id) => ids.includes(id))
          .map((id) => [id, 'is on an order']),
      );
    });
  }
}
