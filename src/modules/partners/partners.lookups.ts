import { Injectable, type OnModuleInit } from '@nestjs/common';
import { PartnerStatus, PartnerType } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { partnerWhere } from './partners.service.js';

const TYPES = Object.values(PartnerType).filter(
  (t) => t !== PartnerType.APPLICATION,
);

/** Lookup `partners`: active partners, optionally of one type. */
@Injectable()
export class PartnersLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register({
      kind: 'partners',
      description: 'Active partners by name, business name, code or phone',
      filters: { type: TYPES.join(' | ') },
      find: async ({ search, limit, ids, filters }) => {
        const type = TYPES.find((t) => t === filters.type?.toUpperCase());
        const rows = await this.prisma.partner.findMany({
          where: ids
            ? { id: { in: ids } }
            : {
                ...partnerWhere({ search, ...(type && { type: [type] }) }),
                type: type ?? { in: TYPES },
                status: PartnerStatus.ACTIVE,
              },
          select: {
            id: true,
            code: true,
            businessName: true,
            name: true,
            primaryPhone: true,
            type: true,
            tier: true,
          },
          orderBy: { businessName: 'asc' },
          take: limit,
        });
        return rows.map((row) => ({
          ...row,
          label: `${row.businessName} (${row.code})`,
        }));
      },
    });
  }
}
