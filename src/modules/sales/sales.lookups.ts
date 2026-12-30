import {
  BadRequestException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { type Prisma, SaleItemKind, SerialStatus } from '@prisma/client';
import { isUUID } from 'class-validator';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PricingService } from '../catalog/pricing/pricing.service.js';
import { VariantUsageRegistry } from '../catalog/variant-usage.registry.js';
import { costText } from '../inventory/dto/common.dto.js';
import {
  PosSerialLookupItemDto,
  PosVariantLookupItemDto,
  SaleReturnLookupItemDto,
} from './dto/sale-lookups.dto.js';
import type { LookupItem, LookupRequest } from '../lookups/lookup-kind.js';
import { LookupRegistry } from '../lookups/lookup.registry.js';
import { SaleDrafts } from './services/sale-drafts.service.js';

const contains = (search: string) =>
  ({ contains: search, mode: 'insensitive' }) as const;
const FILTERS = { customerId: "Show this customer's price" };

const variantSelect = {
  id: true,
  sku: true,
  name: true,
  product: { select: { id: true, name: true, tracking: true } },
} as const;

/** Pickers for the counter; also keeps sold variants from being deleted. */
@Injectable()
export class SalesLookups implements OnModuleInit {
  constructor(
    private readonly registry: LookupRegistry,
    private readonly usage: VariantUsageRegistry,
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly drafts: SaleDrafts,
  ) {}

  onModuleInit(): void {
    this.registry.register(
      {
        kind: 'pos-variants',
        item: PosVariantLookupItemDto,
        description:
          "Variants to sell, with the selected branch's stock and the price",
        permission: 'sales:write',
        filters: FILTERS,
        find: (request) => this.variants(request),
      },
      {
        kind: 'pos-serials',
        item: PosSerialLookupItemDto,
        description:
          'Units in stock at the selected branch, with the price (scan or type a serial)',
        permission: 'sales:write',
        filters: FILTERS,
        find: (request) => this.serials(request),
      },
      {
        kind: 'sale-return-items',
        item: SaleReturnLookupItemDto,
        description:
          'Sale lines of the selected branch that can come back (scan a serial, or type a sale number)',
        permission: 'sale_returns:write',
        filters: { customerId: 'Sold to this customer' },
        find: (request) => this.returnable(request),
      },
    );
    // Back-orders have no stock history yet.
    this.usage.register(async (variantIds, tx) => {
      const rows = await tx.saleItem.groupBy({
        by: ['variantId'],
        where: { variantId: { in: [...variantIds] } },
      });
      return new Map(rows.map((row) => [row.variantId, 'is on a sale']));
    });
  }

  private async variants({
    search,
    limit,
    ids,
    filters,
    user,
    scope,
  }: LookupRequest): Promise<LookupItem[]> {
    const branchId = scope.require();
    const costs = hasPermission(user, 'inventory:costs');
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
        ...variantSelect,
        stockLevels: {
          where: { branchId },
          select: { quantity: true, avgCost: true },
        },
      },
      orderBy: [{ product: { name: 'asc' } }, { sortOrder: 'asc' }],
      take: limit,
    });
    const prices = await this.prices(
      rows.map((r) => r.id),
      filters['customerId'],
    );
    return rows.map((row) => ({
      ...describe(row),
      id: row.id,
      stock: row.stockLevels[0]?.quantity ?? 0,
      price: prices.get(row.id)?.price ?? null,
      mrp: prices.get(row.id)?.maxRetailPrice ?? null,
      cost: costs ? costText(row.stockLevels[0]?.avgCost) : null,
    }));
  }

  private async serials({
    search,
    limit,
    ids,
    filters,
    user,
    scope,
  }: LookupRequest): Promise<LookupItem[]> {
    const branchId = scope.require();
    const costs = hasPermission(user, 'inventory:costs');
    const rows = await this.prisma.serialUnit.findMany({
      where: {
        branchId,
        ...(ids
          ? { id: { in: ids } }
          : {
              status: SerialStatus.IN_STOCK,
              ...(search && {
                OR: [
                  { serial: { contains: search.toUpperCase() } },
                  { variant: { sku: contains(search) } },
                  { variant: { product: { name: contains(search) } } },
                ],
              }),
            }),
      },
      select: {
        id: true,
        serial: true,
        mrp: true,
        unitCost: true,
        variant: {
          select: {
            ...variantSelect,
            stockLevels: { where: { branchId }, select: { avgCost: true } },
          },
        },
      },
      orderBy: { serial: 'asc' },
      take: limit,
    });
    const prices = await this.prices(
      rows.map((r) => r.variant.id),
      filters['customerId'],
    );
    return rows.map((row) => {
      const variant = describe(row.variant);
      const price = prices.get(row.variant.id);
      return {
        ...variant,
        id: row.id,
        label: `${row.serial} ${variant.label}`,
        serial: row.serial,
        price: price?.price ?? null,
        mrp: moneyText(row.mrp) ?? price?.maxRetailPrice ?? null,
        // As the stock ledger costs it when it is sold.
        cost: costs
          ? costText(row.unitCost ?? row.variant.stockLevels[0]?.avgCost)
          : null,
      };
    });
  }

  private async returnable({
    search,
    limit,
    ids,
    filters,
    scope,
  }: LookupRequest): Promise<LookupItem[]> {
    const branchId = scope.require();
    const customerId = filters['customerId'];
    if (customerId !== undefined && !isUUID(customerId)) {
      throw new BadRequestException('customerId must be a UUID.');
    }
    const available: Prisma.SaleItemWhereInput = {
      returnedQty: { lt: this.prisma.saleItem.fields.quantity },
      pendingSerial: null,
      OR: [
        { serialUnitId: null },
        { serialUnit: { status: SerialStatus.SOLD } },
      ],
    };
    const rows = await this.prisma.saleItem.findMany({
      where: {
        sale: { deletedAt: null, branchId, customerId },
        kind: { not: SaleItemKind.TRADE_IN },
        AND: ids
          ? [{ id: { in: ids } }]
          : [
              available,
              ...(search
                ? [
                    {
                      OR: [
                        { serial: { contains: search.toUpperCase() } },
                        { sale: { number: contains(search) } },
                        { variant: { sku: contains(search) } },
                        { variant: { product: { name: contains(search) } } },
                      ],
                    },
                  ]
                : []),
            ],
      },
      select: {
        id: true,
        serial: true,
        quantity: true,
        returnedQty: true,
        lineTotal: true,
        careCharge: true,
        variant: { select: variantSelect },
        sale: {
          select: {
            id: true,
            number: true,
            customer: { select: { id: true, name: true, phone: true } },
          },
        },
      },
      orderBy: [{ sale: { numberValue: 'desc' } }, { sortOrder: 'asc' }],
      take: limit,
    });
    return rows.map(({ variant, sale, ...row }) => {
      const described = describe(variant);
      return {
        ...described,
        id: row.id,
        label: [row.serial, described.label, sale.number]
          .filter(Boolean)
          .join(' '),
        serial: row.serial,
        unitPrice: moneyText(row.lineTotal.div(row.quantity)),
        careCharge: moneyText(row.careCharge),
        available: row.quantity - row.returnedQty,
        saleId: sale.id,
        saleNumber: sale.number,
        customer: sale.customer,
      };
    });
  }

  private async prices(variantIds: string[], customerId?: string) {
    if (customerId !== undefined && !isUUID(customerId)) {
      throw new BadRequestException('customerId must be a UUID.');
    }
    return this.pricing.forVariants(variantIds, {
      customerType: customerId
        ? await this.drafts.customerType(customerId)
        : 'RETAIL',
    });
  }
}

const describe = (variant: {
  id: string;
  sku: string;
  name: string | null;
  product: { id: string; name: string; tracking: string };
}) => ({
  label: `${variant.product.name}${variant.name ? ` ${variant.name}` : ''} (${variant.sku})`,
  variantId: variant.id,
  sku: variant.sku,
  variantName: variant.name,
  productId: variant.product.id,
  productName: variant.product.name,
  tracking: variant.product.tracking,
});
