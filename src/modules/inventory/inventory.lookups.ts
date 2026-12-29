import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { type Prisma, SerialStatus } from '@prisma/client';
import { isUUID } from 'class-validator';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import type { LookupItem, LookupRequest } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { StockVariantLookupItemDto } from './dto/stock-lookups.dto.js';
import { normalizeSerial } from './ledger/serials.js';

const STATUSES = Object.values(SerialStatus);

const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;

/**
 * Pickers for stock screens (Laravel selected/search-product-serial,
 * stock-transfer-search-serial, product/variant-serial/{variantId}).
 */
@Injectable()
export class InventoryLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'serials',
        description:
          'Serial units, in stock unless status says otherwise: the branch in branchId, else the selected one, else all your branches',
        permission: 'inventory:read',
        filters: {
          branchId: 'Branch ID',
          variantId: 'Units of this variant',
          productId: 'Units of this product',
          status: `One of ${STATUSES.join(', ')} (default IN_STOCK)`,
        },
        find: (request) => {
          const status = request.filters['status'] ?? SerialStatus.IN_STOCK;
          if (!STATUSES.includes(status as SerialStatus)) {
            throw new BadRequestException(
              `status must be one of ${STATUSES.join(', ')}.`,
            );
          }
          return this.units(request, {
            branch: optionalBranch(request),
            status: status as SerialStatus,
          });
        },
      },
      {
        kind: 'sold-serials',
        description:
          'Sold serial units, for warranty requests and claims (needs only warranties:read): the branch in branchId, else the selected one, else all your branches',
        permission: 'warranties:read',
        filters: {
          branchId: 'Branch ID',
          variantId: 'Units of this variant',
          productId: 'Units of this product',
        },
        find: (request) =>
          this.units(request, {
            branch: optionalBranch(request),
            status: SerialStatus.SOLD,
          }),
      },
      {
        kind: 'transfer-serials',
        description:
          'Units in stock at the sending branch (fromBranchId, else the selected one), to put on a transfer',
        permission: 'stock_transfers:write',
        filters: {
          fromBranchId: 'Sending branch ID',
          variantId: 'Units of this variant',
        },
        find: (request) =>
          this.units(request, {
            branch: { branchId: requiredBranch(request, 'fromBranchId') },
            status: SerialStatus.IN_STOCK,
          }),
      },
      {
        kind: 'stock-branches',
        description:
          'Every active branch, shops, warehouses and online stores (stock can be sent to any)',
        find: async ({ search, limit, ids }) => {
          const rows = await this.prisma.branch.findMany({
            where: {
              isActive: true,
              ...(ids
                ? { id: { in: ids } }
                : search && {
                    OR: [
                      { name: contains(search) },
                      { code: contains(search) },
                    ],
                  }),
            },
            select: { id: true, name: true, code: true, type: true },
            orderBy: { code: 'asc' },
            take: limit,
          });
          return rows.map((row) => ({
            ...row,
            label: `${row.code} ${row.name}`,
          }));
        },
      },
      {
        kind: 'stock-variants',
        description:
          "Variants with the branch's count (branchId, else the selected one, else every branch you work in): for transfers and adjustments by quantity",
        permission: 'inventory:read',
        item: StockVariantLookupItemDto,
        filters: {
          branchId: 'Branch ID',
          inStock: 'true: only variants the branch holds',
          tracking: 'NONE or SERIAL',
        },
        find: async (request) => {
          const { search, limit, ids, filters, scope } = request;
          const one = filters['branchId'] ?? scope.branchId;
          const held: Prisma.StockLevelWhereInput = one
            ? { branchId: checkBranch(scope, one, 'branchId') }
            : scope.where();
          const tracking = filters['tracking'];
          if (
            tracking !== undefined &&
            tracking !== 'NONE' &&
            tracking !== 'SERIAL'
          ) {
            throw new BadRequestException('tracking must be NONE or SERIAL.');
          }
          const rows = await this.prisma.productVariant.findMany({
            where: {
              product: {
                deletedAt: null,
                ...(tracking && { tracking: tracking as 'NONE' | 'SERIAL' }),
              },
              ...(filters['inStock'] === 'true' && {
                stockLevels: { some: { ...held, quantity: { gt: 0 } } },
              }),
              ...(ids
                ? { id: { in: ids } }
                : search && {
                    OR: [
                      { sku: contains(search) },
                      { barcode: search },
                      { name: contains(search) },
                      { product: { name: contains(search) } },
                    ],
                  }),
            },
            select: {
              id: true,
              sku: true,
              name: true,
              product: { select: { id: true, name: true, tracking: true } },
              stockLevels: { where: held, select: { quantity: true } },
              price: { select: { maxRetailPrice: true } },
            },
            orderBy: [{ product: { name: 'asc' } }, { sortOrder: 'asc' }],
            take: limit,
          });
          return rows.map((row) => ({
            id: row.id,
            label: `${row.product.name}${row.name ? ` ${row.name}` : ''} (${row.sku})`,
            sku: row.sku,
            variantName: row.name,
            productId: row.product.id,
            productName: row.product.name,
            tracking: row.product.tracking,
            variantId: row.id,
            quantity: row.stockLevels.reduce((sum, s) => sum + s.quantity, 0),
            mrp: moneyText(row.price?.maxRetailPrice),
          }));
        },
      },
    );
  }

  private async units(
    { search, limit, ids, filters }: LookupRequest,
    { branch, status }: { branch: BranchFilter; status: SerialStatus },
  ): Promise<LookupItem[]> {
    for (const key of ['variantId', 'productId']) {
      const value = filters[key];
      if (value !== undefined && !isUUID(value)) {
        throw new BadRequestException(`${key} must be a UUID.`);
      }
    }
    const where: Prisma.SerialUnitWhereInput = ids
      ? { id: { in: ids }, ...branch }
      : {
          ...branch,
          status,
          variantId: filters['variantId'],
          ...(filters['productId'] && {
            variant: { productId: filters['productId'] },
          }),
          ...(search && { serial: { contains: normalizeSerial(search) } }),
        };
    const rows = await this.prisma.serialUnit.findMany({
      where,
      select: {
        id: true,
        serial: true,
        status: true,
        branchId: true,
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: { select: { name: true } },
          },
        },
      },
      orderBy: { serial: 'asc' },
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      label: `${row.serial} ${row.variant.product.name}${row.variant.name ? ` ${row.variant.name}` : ''}`,
      serial: row.serial,
      status: row.status,
      branchId: row.branchId,
      variantId: row.variant.id,
      sku: row.variant.sku,
      productName: row.variant.product.name,
      variantName: row.variant.name,
    }));
  }
}

type BranchFilter = { branchId?: string | { in: string[] } };

function checkBranch(
  scope: BranchScope,
  branchId: string,
  field: string,
): string {
  if (!isUUID(branchId))
    throw new BadRequestException(`${field} must be a UUID.`);
  if (!scope.canAccess(branchId)) {
    throw new ForbiddenException('You do not work in this branch.');
  }
  return branchId;
}

/** The branch given or selected, else every branch the user works in. */
function optionalBranch({ filters, scope }: LookupRequest): BranchFilter {
  const branchId = filters['branchId'];
  if (branchId) return { branchId: checkBranch(scope, branchId, 'branchId') };
  return scope.where();
}

/** The branch given or selected; one is needed. */
function requiredBranch(
  { filters, scope }: LookupRequest,
  field: string,
): string {
  const branchId = filters[field] ?? scope.branchId;
  if (!branchId) {
    throw new BadRequestException(`Give ${field} or select a branch.`);
  }
  return checkBranch(scope, branchId, field);
}
