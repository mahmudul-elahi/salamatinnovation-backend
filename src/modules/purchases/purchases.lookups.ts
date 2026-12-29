import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { type Prisma, PurchaseKind, SerialStatus } from '@prisma/client';
import { isUUID } from 'class-validator';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { LookupItem, LookupRequest } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import {
  PurchaseReturnLookupItemDto,
  PurchaseVariantLookupItemDto,
} from './dto/purchase-lookups.dto.js';
import { returnable } from './services/purchase-returns.service.js';

const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;

/**
 * Pickers for the purchase screens (Laravel selected/search-product and
 * purchase-return-search-serial).
 */
@Injectable()
export class PurchasesLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly prisma: PrismaService,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'purchase-variants',
        description:
          'Variants to buy, with the price last paid for each (lastPrice, null if never bought)',
        permission: 'purchases:write',
        item: PurchaseVariantLookupItemDto,
        find: (request) => this.variants(request),
      },
      {
        kind: 'purchase-return-items',
        description:
          'Purchase lines the selected branch can send back: units in stock there, and quantities it bought',
        permission: 'purchase_returns:write',
        filters: { supplierId: 'Bought from this supplier' },
        item: PurchaseReturnLookupItemDto,
        find: (request) => this.returnable(request),
      },
    );
  }

  private async variants({
    search,
    limit,
    ids,
  }: LookupRequest): Promise<LookupItem[]> {
    const rows = await this.prisma.productVariant.findMany({
      where: {
        product: { deletedAt: null },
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
        purchaseItems: {
          where: { purchase: { deletedAt: null } },
          select: { unitPrice: true },
          orderBy: [
            { purchase: { date: 'desc' } },
            { purchase: { createdAt: 'desc' } },
          ],
          take: 1,
        },
      },
      orderBy: [{ product: { name: 'asc' } }, { sortOrder: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      variantId: row.id,
      label: `${row.product.name}${row.name ? ` ${row.name}` : ''} (${row.sku})`,
      sku: row.sku,
      variantName: row.name,
      productId: row.product.id,
      productName: row.product.name,
      tracking: row.product.tracking,
      lastPrice: moneyText(row.purchaseItems[0]?.unitPrice),
    }));
  }

  private async returnable({
    search,
    limit,
    ids,
    filters,
    scope,
  }: LookupRequest): Promise<LookupItem[]> {
    const branchId = scope.require();
    const supplierId = filters['supplierId'];
    if (supplierId !== undefined && !isUUID(supplierId)) {
      throw new BadRequestException('supplierId must be a UUID.');
    }
    const available: Prisma.PurchaseItemWhereInput = {
      returnedQty: { lt: this.prisma.purchaseItem.fields.quantity },
      OR: [
        { serialUnit: { branchId, status: SerialStatus.IN_STOCK } },
        { serialUnitId: null, purchase: { branchId } },
      ],
    };
    const matches: Prisma.PurchaseItemWhereInput[] = search
      ? [
          {
            OR: [
              { serialUnit: { serial: { contains: search.toUpperCase() } } },
              { purchase: { number: contains(search) } },
              { variant: { sku: contains(search) } },
              { variant: { product: { name: contains(search) } } },
            ],
          },
        ]
      : [];
    // Lines already on a return still show when asked for by ID.
    const chosen: Prisma.PurchaseItemWhereInput = {
      id: { in: ids ?? [] },
      OR: [
        { purchase: { branchId } },
        { serialUnit: { branchId } },
        { returnItems: { some: { return: { branchId } } } },
      ],
    };
    const rows = await this.prisma.purchaseItem.findMany({
      where: {
        purchase: { deletedAt: null, kind: PurchaseKind.NORMAL, supplierId },
        AND: ids ? [chosen] : [available, returnable, ...matches],
      },
      select: {
        id: true,
        quantity: true,
        returnedQty: true,
        unitPrice: true,
        serialUnit: { select: { serial: true } },
        variant: {
          select: {
            id: true,
            sku: true,
            name: true,
            product: { select: { id: true, name: true, tracking: true } },
          },
        },
        purchase: {
          select: {
            id: true,
            number: true,
            supplier: { select: { id: true, name: true, phone: true } },
          },
        },
      },
      orderBy: [{ purchase: { date: 'desc' } }, { id: 'asc' }],
      take: limit,
    });
    return rows.map((row) => ({
      id: row.id,
      label: [
        row.serialUnit?.serial,
        row.variant.product.name,
        row.variant.name,
        `(${row.purchase.number})`,
      ]
        .filter(Boolean)
        .join(' '),
      serial: row.serialUnit?.serial ?? null,
      variantId: row.variant.id,
      sku: row.variant.sku,
      variantName: row.variant.name,
      productId: row.variant.product.id,
      productName: row.variant.product.name,
      tracking: row.variant.product.tracking,
      unitPrice: moneyText(row.unitPrice),
      available: row.quantity - row.returnedQty,
      purchaseId: row.purchase.id,
      purchaseNumber: row.purchase.number,
      supplier: row.purchase.supplier,
    }));
  }
}
