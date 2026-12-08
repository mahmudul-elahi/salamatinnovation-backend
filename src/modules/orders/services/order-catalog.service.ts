import { BadRequestException, Injectable } from '@nestjs/common';
import { type Prisma, ProductStatus } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PricingService } from '../../catalog/pricing/pricing.service.js';
import { GeoService } from '../../geo/geo.service.js';
import { stockVariantSelect } from '../../inventory/dto/common.dto.js';
import { DELIVERY_SETTINGS } from '../../settings/definitions/orders.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import { orderLine } from '../order-math.js';

/** Most units of a variant a customer orders at once (Laravel's limit). */
export const ONLINE_MAX_QUANTITY = 10;

export interface LineRequest {
  variantId: string;
  quantity: number;
  carePlanId?: string | null;
  giftVariantId?: string | null;
}

const select = {
  ...stockVariantSelect,
  isActive: true,
  isPreorder: true,
  product: {
    select: {
      ...stockVariantSelect.product.select,
      status: true,
      isOnline: true,
      posOnly: true,
      deletedAt: true,
      purchasePoint: true,
      bookingAmount: true,
      carePlans: {
        where: { carePlan: { isActive: true } },
        select: {
          carePlan: { select: { id: true, name: true, percent: true } },
        },
      },
      giftRule: {
        select: {
          isActive: true,
          items: { select: { productId: true, variantId: true } },
        },
      },
    },
  },
} satisfies Prisma.ProductVariantSelect;

type Variant = Prisma.ProductVariantGetPayload<{ select: typeof select }>;

/** An order line as it would be saved now, with what is wrong with it. */
export interface PricedLine {
  variant: Variant;
  quantity: number;
  unitPrice: Decimal;
  unitDiscount: Decimal;
  lineTotal: Decimal;
  carePlanId: string | null;
  carePlanName: string | null;
  carePercent: Decimal;
  careCharge: Decimal;
  purchasePoint: number;
  gift: Variant | null;
  /** The deposit for the line. */
  booking: Decimal;
  problem: string | null;
}

/** What an order line costs, whether it can be ordered, and delivery. */
@Injectable()
export class OrderCatalog {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pricing: PricingService,
    private readonly settings: SettingsService,
    private readonly geo: GeoService,
  ) {}

  /**
   * Prices the lines, in order. `online`: the storefront's rules (shown
   * online, in stock, at most 10); staff may order ahead of stock.
   * A variant that does not exist is a 400.
   */
  async price(
    lines: readonly LineRequest[],
    { online }: { online: boolean },
  ): Promise<PricedLine[]> {
    const ids = lines.map((l) => l.variantId);
    const giftIds = lines.flatMap((l) => l.giftVariantId ?? []);
    const [rows, prices, stock] = await Promise.all([
      this.prisma.productVariant.findMany({
        where: { id: { in: [...new Set([...ids, ...giftIds])] } },
        select,
      }),
      this.pricing.forVariants(ids),
      online ? this.available(ids) : new Map<string, number>(),
    ]);
    const variants = new Map(rows.map((r) => [r.id, r]));
    return lines.map((line) => {
      const variant = variants.get(line.variantId);
      if (!variant) {
        throw new BadRequestException(`Variant ${line.variantId} not found.`);
      }
      const { product } = variant;
      const price = prices.get(variant.id);
      const unitPrice = new Decimal(price?.maxRetailPrice ?? 0);
      const unitDiscount = Decimal.max(
        unitPrice.minus(price?.sellingPrice ?? 0),
        0,
      );
      const care = product.carePlans.find(
        (c) => c.carePlan.id === line.carePlanId,
      )?.carePlan;
      const carePercent = new Decimal(care?.percent.toString() ?? 0);
      const gift = variants.get(line.giftVariantId ?? '') ?? null;
      const name = [product.name, variant.name].filter(Boolean).join(' ');
      const left = stock.get(variant.id) ?? 0;
      const problem =
        product.deletedAt || !price
          ? `${name} is not for sale.`
          : online &&
              (!variant.isActive ||
                product.status !== ProductStatus.ACTIVE ||
                !product.isOnline ||
                product.posOnly)
            ? `${name} is not sold online.`
            : online && line.quantity > ONLINE_MAX_QUANTITY
              ? `${name}: at most ${ONLINE_MAX_QUANTITY} per order.`
              : online && !variant.isPreorder && left < line.quantity
                ? left > 0
                  ? `Only ${left} of ${name} left.`
                  : `${name} is out of stock.`
                : line.carePlanId && !care
                  ? `${name}: this care plan is not offered.`
                  : line.giftVariantId && !(gift && isGiftOf(variant, gift))
                    ? `${name}: this gift is not offered.`
                    : null;
      return {
        variant,
        quantity: line.quantity,
        unitPrice,
        unitDiscount,
        ...orderLine({
          quantity: line.quantity,
          unitPrice,
          unitDiscount,
          carePercent,
        }),
        carePlanId: care?.id ?? null,
        carePlanName: care?.name ?? null,
        carePercent,
        purchasePoint: product.purchasePoint * line.quantity,
        gift,
        booking: new Decimal(product.bookingAmount?.toString() ?? 0).times(
          line.quantity,
        ),
        problem,
      };
    });
  }

  /** The same, refusing lines that cannot be ordered. */
  async accept(
    lines: readonly LineRequest[],
    options: { online: boolean },
  ): Promise<PricedLine[]> {
    const priced = await this.price(lines, options);
    const problems = priced.flatMap((l) => l.problem ?? []);
    if (problems.length > 0) throw new BadRequestException(problems);
    return priced;
  }

  /** In stock over every active branch, less what is set aside. */
  async available(variantIds: readonly string[]): Promise<Map<string, number>> {
    const variantId = { in: [...variantIds] };
    const branch = { isActive: true };
    const [levels, reserved] = await Promise.all([
      this.prisma.stockLevel.groupBy({
        by: ['variantId'],
        where: { variantId, branch },
        _sum: { quantity: true },
      }),
      this.prisma.stockReservation.groupBy({
        by: ['variantId'],
        where: { variantId, branch },
        _sum: { quantity: true },
      }),
    ]);
    const taken = new Map(
      reserved.map((r) => [r.variantId, r._sum.quantity ?? 0]),
    );
    return new Map(
      levels.map((l) => [
        l.variantId,
        Math.max((l._sum.quantity ?? 0) - (taken.get(l.variantId) ?? 0), 0),
      ]),
    );
  }

  /** The area's own charge, else the one for inside or outside Dhaka. */
  async shipping(place: {
    districtId?: number | null;
    areaId?: number | null;
  }): Promise<Decimal> {
    if (place.areaId) {
      // Not the cached row: staff may have just changed the charge.
      const area = await this.prisma.area.findUnique({
        where: { id: place.areaId },
        select: { shippingCharge: true },
      });
      if (area?.shippingCharge) {
        return new Decimal(area.shippingCharge.toString());
      }
    }
    const [{ district }, charges] = await Promise.all([
      this.geo.names({ districtId: place.districtId }),
      this.settings.get(DELIVERY_SETTINGS),
    ]);
    return new Decimal(
      district?.name.toLowerCase() === 'dhaka'
        ? charges.insideDhakaCharge
        : charges.outsideDhakaCharge,
    );
  }
}

/** A variant the product's gift set-up names, or any of a named product. */
function isGiftOf(variant: Variant, gift: Variant): boolean {
  const rule = variant.product.giftRule;
  return Boolean(
    rule?.isActive &&
    gift.isActive &&
    !gift.product.deletedAt &&
    rule.items.some((item) =>
      item.variantId
        ? item.variantId === gift.id
        : item.productId === gift.product.id,
    ),
  );
}

/** The columns of an order line. */
export const itemColumns = (line: PricedLine, sortOrder: number) => ({
  variantId: line.variant.id,
  quantity: line.quantity,
  unitPrice: line.unitPrice.toFixed(4),
  unitDiscount: line.unitDiscount.toFixed(4),
  lineTotal: line.lineTotal.toFixed(4),
  carePlanId: line.carePlanId,
  carePlanName: line.carePlanName,
  carePercent: line.carePercent.toFixed(4),
  careCharge: line.careCharge.toFixed(4),
  purchasePoint: line.purchasePoint,
  giftVariantId: line.gift?.id ?? null,
  sortOrder,
});
