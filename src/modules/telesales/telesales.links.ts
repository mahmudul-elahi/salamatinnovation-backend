import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service.js';
import { ContactTimelineRegistry } from '../contacts/contact-timeline.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';

/** The result picker, and calls in the contact's timeline. */
@Injectable()
export class TelesalesLinks implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly lookups: LookupRegistry,
    private readonly timeline: ContactTimelineRegistry,
  ) {}

  onModuleInit(): void {
    this.lookups.register({
      kind: 'telesale-results',
      description: 'Results a telesales call can have',
      permission: 'telesales:read',
      find: async ({ search, limit, ids }) => {
        const rows = await this.prisma.telesaleResult.findMany({
          where: ids
            ? { id: { in: ids } }
            : {
                isActive: true,
                ...(search && {
                  name: { contains: search, mode: 'insensitive' as const },
                }),
              },
          orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
          take: limit,
        });
        return rows.map(({ id, name, color }) => ({ id, label: name, color }));
      },
    });
    this.timeline.register({
      type: 'telesales',
      description: 'Telesales calls',
      permission: 'telesales:read',
      events: async ({ contact, to }) => {
        const rows = await this.prisma.telesale.findMany({
          where: {
            deletedAt: null,
            // Also the calls before they became a customer.
            OR: [{ contactId: contact.id }, { customerPhone: contact.phone }],
            createdAt: { lte: to },
          },
          include: {
            result: { select: { name: true } },
            product: { select: { name: true } },
          },
        });
        return rows.map((row) => ({
          id: row.id,
          at: row.createdAt,
          type: 'telesales.call',
          title: [
            'Telesales call',
            row.product?.name ?? row.customProduct,
            row.result?.name,
          ]
            .filter(Boolean)
            .join(': '),
        }));
      },
    });
  }
}
