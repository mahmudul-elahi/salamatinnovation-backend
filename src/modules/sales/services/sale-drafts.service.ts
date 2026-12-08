import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import {
  type DiscountType,
  PartnerStatus,
  PartnerType,
  SaleItemKind,
  SalesChannel,
  SerialStatus,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PricingService } from '../../catalog/pricing/pricing.service.js';
import type { CustomerType } from '../../catalog/pricing/selling-price.js';
import { STATUS_WORDS } from '../../inventory/ledger/serials.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { devicePrice } from '../../pre-owned/pre-owned.rules.js';
import {
  type AppliedCoupon,
  CouponsService,
} from '../../promotions/services/coupons.service.js';
import type { SaleLineInputDto, UpdateSaleDto } from '../dto/sale.dto.js';
import {
  type LineAmounts,
  lineAmounts,
  type SaleCharges,
  type SaleTotals,
  saleTotals,
} from '../sale-math.js';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SaleLine extends LineAmounts {
  kind: SaleItemKind;
  variantId: string;
  serial: string | null;
  /** The unit to take from stock; null for trade-ins and back-orders. */
  serialUnitId: string | null;
  /** A back-order that has no unit yet. */
  isWaiting: boolean;
  quantity: number;
  mrp: string | null;
  unitPrice: Decimal;
  discountType: DiscountType | null;
  discountValue: Decimal;
  /** Its share of the coupon; part of discountAmount. */
  couponDiscount: Decimal;
  carePlanId: string | null;
  carePlanName: string | null;
  warrantyUntil: Date | null;
  note: string | null;
}

export interface WorkedOutSale {
  coupon: AppliedCoupon | null;
  lines: SaleLine[];
  charges: SaleCharges;
  totals: SaleTotals;
}

/** A line the sale already has, so its own unit is not "already sold". */
export interface OwnUnit {
  kind: SaleItemKind;
  serial: string | null;
  serialUnitId: string | null;
}

function salePrice(device: Parameters<typeof devicePrice>[0]): string {
  const { unitPrice, unitDiscount } = devicePrice(device);
  return unitPrice.minus(unitDiscount).toFixed(2);
}

/**
 * Turns what the cashier sent into lines with units, prices and totals.
 * The ledger checks stock again, under lock, when the sale is saved.
 */
@Injectable()
export class SaleDrafts {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockSupport,
    private readonly pricing: PricingService,
    private readonly coupons: CouponsService,
  ) {}

  /** A contact that is an active dealer or B2B partner pays their price. */
  async customerType(customerId: string): Promise<CustomerType> {
    const contact = await this.prisma.contact.findUnique({
      where: { id: customerId },
      select: { phone: true },
    });
    const partner =
      contact &&
      (await this.prisma.partner.findFirst({
        where: { primaryPhone: contact.phone, status: PartnerStatus.ACTIVE },
        select: { type: true },
      }));
    if (partner?.type === PartnerType.DEALER) return 'DEALER';
    if (partner?.type === PartnerType.B2B) return 'B2B';
    return 'RETAIL';
  }

  async workOut(
    branchId: string,
    date: Date,
    dto: Pick<
      UpdateSaleDto,
      | 'customerId'
      | 'items'
      | 'taxPercent'
      | 'taxAmount'
      | 'shippingCost'
      | 'extraCharge'
      | 'couponCode'
    >,
    own: OwnUnit[] = [],
    /** The coupon the sale already has. */
    agreedCoupon: string | null = null,
  ): Promise<WorkedOutSale> {
    const lines = await this.lines(branchId, date, dto, own);
    const coupon = dto.couponCode
      ? await this.useCoupon(
          dto.couponCode,
          lines,
          dto.customerId,
          dto.couponCode === agreedCoupon,
        )
      : null;
    const charges: SaleCharges = {
      taxPercent: dto.taxPercent ? new Decimal(dto.taxPercent) : null,
      taxAmount: new Decimal(dto.taxAmount ?? 0),
      shippingCost: new Decimal(dto.shippingCost ?? 0),
      extraCharge: new Decimal(dto.extraCharge ?? 0),
    };
    return { lines, coupon, charges, totals: saleTotals(lines, charges) };
  }

  /**
   * Takes the coupon off the lines themselves, so returns and reports see
   * the real price. Care plans cost what they did without it.
   */
  private async useCoupon(
    code: string,
    lines: SaleLine[],
    contactId: string,
    agreed: boolean,
  ): Promise<AppliedCoupon> {
    const sold = lines.filter(
      (l) => l.kind === SaleItemKind.STOCK || l.kind === SaleItemKind.BACKORDER,
    );
    const devices = await this.prisma.preOwned.findMany({
      where: {
        serialUnitId: { in: sold.flatMap((l) => l.serialUnitId ?? []) },
      },
      select: { id: true, serialUnitId: true },
    });
    const coupon = await this.coupons.apply(
      code,
      sold.map((line) => ({
        variantId: line.variantId,
        preOwnedId: devices.find((d) => d.serialUnitId === line.serialUnitId)
          ?.id,
        amount: line.lineTotal,
      })),
      { channel: SalesChannel.POS, customer: { contactId }, agreed },
    );
    sold.forEach((line, i) => {
      line.couponDiscount = coupon.shares[i];
      line.discountAmount = line.discountAmount.plus(coupon.shares[i]);
      line.lineTotal = line.lineTotal.minus(coupon.shares[i]);
    });
    return coupon;
  }

  private async lines(
    branchId: string,
    date: Date,
    { customerId, items }: Pick<UpdateSaleDto, 'customerId' | 'items'>,
    own: OwnUnit[],
  ): Promise<SaleLine[]> {
    const serials = items.map((item, i) =>
      item.serial === undefined
        ? null
        : this.stock.serial(item.serial, `items[${i}]`),
    );
    const { bySerial: units } = await this.stock.units(
      [],
      serials.flatMap((s) => s ?? []),
    );
    const variantIds = items.map((item, i) => {
      const id = item.variantId ?? units.get(serials[i] ?? '')?.variantId;
      if (!id) {
        throw new BadRequestException(
          `items[${i}]: ${serials[i] ? `serial ${serials[i]} is not known; give its variantId` : 'give a variantId or a serial'}.`,
        );
      }
      return id;
    });
    const variants = await this.stock.variants(
      variantIds.map((variantId, i) => ({ variantId, label: `items[${i}]` })),
    );
    const [prices, details, branches, devices] = await Promise.all([
      this.customerType(customerId).then((customerType) =>
        this.pricing.forVariants([...variants.keys()], { customerType }),
      ),
      this.prisma.productVariant.findMany({
        where: { id: { in: [...variants.keys()] } },
        select: {
          id: true,
          product: {
            select: {
              warrantyDays: true,
              carePlans: {
                where: { carePlan: { isActive: true } },
                select: {
                  carePlan: { select: { id: true, name: true, percent: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.branch.findMany({ select: { id: true, name: true } }),
      this.prisma.preOwned.findMany({
        where: {
          serialUnit: { serial: { in: serials.flatMap((s) => s ?? []) } },
        },
        select: {
          serialUnitId: true,
          price: true,
          discountType: true,
          discountValue: true,
          carePlans: {
            where: { carePlan: { isActive: true } },
            select: {
              carePlan: { select: { id: true, name: true, percent: true } },
            },
          },
        },
      }),
    ]);
    const products = new Map(details.map((d) => [d.id, d.product]));
    const seen = new Set<string>();

    return items.map((item, i) => {
      const label = `items[${i}]`;
      const variantId = variantIds[i];
      const variant = variants.get(variantId)!;
      const serial = serials[i];
      const quantity = item.quantity ?? 1;
      let kind = item.kind ?? SaleItemKind.STOCK;
      let serialUnitId: string | null = null;

      if (variant.tracking !== TrackingMode.SERIAL) {
        if (serial) {
          throw new BadRequestException(
            `${label}: ${variant.sku} is not tracked by serial number.`,
          );
        }
        if (kind === SaleItemKind.BACKORDER) {
          throw new BadRequestException(
            `${label}: only products with serial numbers can be sold before they are bought.`,
          );
        }
      } else {
        if (!serial || quantity !== 1) {
          throw new BadRequestException(
            `${label}: ${variant.sku} is tracked by serial number: one line per unit, with its serial.`,
          );
        }
        if (seen.has(serial)) {
          throw new BadRequestException(
            `${label}: serial ${serial} is listed twice.`,
          );
        }
        seen.add(serial);
        if (kind !== SaleItemKind.TRADE_IN) {
          const unit = units.get(serial);
          const mine = own.find(
            (o) =>
              o.kind !== SaleItemKind.TRADE_IN &&
              o.serial === serial &&
              o.serialUnitId,
          );
          const inStock = unit?.status === SerialStatus.IN_STOCK;
          const here = inStock && unit.branchId === branchId;
          const place = branches.find((b) => b.id === unit?.branchId)?.name;
          if (unit && (here || mine)) {
            if (unit.variantId !== variantId) {
              throw new BadRequestException(
                `${label}: serial ${serial} is not a unit of ${variant.sku}.`,
              );
            }
            serialUnitId = unit.id;
            // In stock after all, so it is an ordinary sale.
            if (kind === SaleItemKind.BACKORDER) kind = SaleItemKind.STOCK;
          } else if (kind !== SaleItemKind.BACKORDER) {
            throw new ConflictException(
              `Serial ${serial} is not in this branch's stock: it is ${!unit ? 'not known' : inStock ? `in stock at ${place}` : STATUS_WORDS[unit.status]}.`,
            );
          } else if (inStock) {
            throw new ConflictException(
              `Serial ${serial} is in stock at ${place}; transfer it here to sell it.`,
            );
          } else if (
            unit &&
            unit.status !== SerialStatus.GENERATED &&
            unit.status !== SerialStatus.RETURNED_TO_SUPPLIER
          ) {
            throw new ConflictException(
              `Serial ${serial} cannot be sold: it is ${STATUS_WORDS[unit.status]}.`,
            );
          }
        }
      }

      const price = prices.get(variantId);
      // A used device has a price and care plans of its own.
      const device = devices.find((d) => d.serialUnitId === serialUnitId);
      const unitPrice = this.price(
        item,
        kind,
        device ? salePrice(device) : price?.price,
        label,
      );
      const product = products.get(variantId)!;
      const plain =
        kind === SaleItemKind.STOCK || kind === SaleItemKind.BACKORDER;
      const care = item.carePlanId
        ? (device ?? product).carePlans.find(
            (c) => c.carePlan.id === item.carePlanId,
          )?.carePlan
        : null;
      if (item.carePlanId && (!plain || !care)) {
        throw new BadRequestException(
          `${label}: this care plan is not offered with ${variant.sku}.`,
        );
      }
      const discountType = plain ? (item.discountType ?? null) : null;
      const discountValue = new Decimal(
        discountType ? (item.discountValue ?? 0) : 0,
      );
      return {
        kind,
        variantId,
        serial,
        serialUnitId,
        isWaiting: kind === SaleItemKind.BACKORDER,
        quantity,
        mrp:
          moneyText(
            kind === SaleItemKind.TRADE_IN
              ? null
              : units.get(serial ?? '')?.mrp,
          ) ??
          price?.maxRetailPrice ??
          null,
        unitPrice,
        discountType,
        discountValue,
        couponDiscount: new Decimal(0),
        carePlanId: item.agreedCare?.id ?? care?.id ?? null,
        carePlanName: item.agreedCare?.name ?? care?.name ?? null,
        warrantyUntil:
          plain && product.warrantyDays
            ? new Date(date.getTime() + product.warrantyDays * DAY_MS)
            : null,
        note: item.note ?? null,
        ...lineAmounts({
          kind,
          quantity,
          unitPrice,
          discountType,
          discountValue,
          carePercent: care ? new Decimal(care.percent.toString()) : null,
        }),
        ...(item.agreedCare && {
          careCharge: new Decimal(item.agreedCare.charge),
        }),
      };
    });
  }

  private price(
    item: SaleLineInputDto,
    kind: SaleItemKind,
    listed: string | undefined,
    label: string,
  ): Decimal {
    if (kind === SaleItemKind.GIFT) return new Decimal(0);
    const price =
      item.unitPrice ?? (kind === SaleItemKind.TRADE_IN ? undefined : listed);
    if (price === undefined) {
      throw new BadRequestException(`${label}: give a unitPrice.`);
    }
    return new Decimal(price);
  }
}
