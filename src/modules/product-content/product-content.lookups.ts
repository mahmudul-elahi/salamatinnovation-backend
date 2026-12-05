import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { isUUID } from 'class-validator';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';

const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;

/**
 * Pickers for product content (Laravel selected/specifications,
 * all-specifications/{id}, selected/cares).
 */
@Injectable()
export class ProductContentLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'spec-groups',
        description: 'Specification groups (Display, Camera…), in their order',
        find: async ({ search, limit, ids }) => {
          const rows = await this.prisma.specGroup.findMany({
            where: ids
              ? { id: { in: ids }, parentId: null }
              : { parentId: null, ...(search && { name: contains(search) }) },
            select: { id: true, name: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            take: limit,
          });
          return rows.map((row) => ({ ...row, label: row.name }));
        },
      },
      {
        kind: 'spec-items',
        description: 'Items of specification groups (Size, Resolution…)',
        filters: { groupId: 'Items of this group' },
        find: async ({ search, limit, ids, filters }) => {
          const groupId = filters['groupId'];
          if (groupId !== undefined && !isUUID(groupId)) {
            throw new BadRequestException('groupId must be a UUID.');
          }
          const rows = await this.prisma.specGroup.findMany({
            where: ids
              ? { id: { in: ids }, parentId: { not: null } }
              : {
                  parentId: groupId ?? { not: null },
                  ...(search && { name: contains(search) }),
                },
            select: {
              id: true,
              name: true,
              parentId: true,
              parent: { select: { name: true } },
            },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            take: limit,
          });
          return rows.map((row) => ({
            id: row.id,
            label: row.name,
            name: row.name,
            groupId: row.parentId,
            groupName: row.parent?.name ?? null,
          }));
        },
      },
      {
        kind: 'care-plans',
        description: 'Active care plans, with their percentage',
        filters: { productId: 'Only the plans this product offers' },
        find: async ({ search, limit, ids, filters }) => {
          const productId = filters['productId'];
          if (productId !== undefined && !isUUID(productId)) {
            throw new BadRequestException('productId must be a UUID.');
          }
          const rows = await this.prisma.carePlan.findMany({
            where: ids
              ? { id: { in: ids } }
              : {
                  isActive: true,
                  ...(search && { name: contains(search) }),
                  ...(productId && { products: { some: { productId } } }),
                },
            select: { id: true, name: true, percent: true },
            orderBy: { name: 'asc' },
            take: limit,
          });
          return rows.map((row) => ({
            id: row.id,
            label: `${row.name} (${moneyText(row.percent)}%)`,
            name: row.name,
            percent: moneyText(row.percent),
          }));
        },
      },
    );
  }
}
