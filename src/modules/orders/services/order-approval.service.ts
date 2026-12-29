import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import {
  DiscountType,
  OrderStatus,
  SaleItemKind,
  SerialStatus,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { splitMoney, sum } from '../../accounting/ledger/allocation.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { normalizeSerial } from '../../inventory/ledger/serials.js';
import { StockSupport } from '../../inventory/services/stock-support.js';
import { decimal } from '../../purchases/services/purchase-support.js';
import type {
  CreateSaleDto,
  SaleLineInputDto,
} from '../../sales/dto/sale.dto.js';
import { SalesService } from '../../sales/services/sales.service.js';
import type {
  ApprovedItemDto,
  ApprovedUnitDto,
  ApproveOrderDto,
  OrderDetailDto,
} from '../dto/order.dto.js';
import { type OrderRow, unbooked } from '../order-row.js';
import { STATUS_LABELS } from '../order-status.js';
import { ORDER_STATUS_EVENT, type OrderStatusEvent } from '../orders.events.js';
import { OrderPayments } from './order-payments.service.js';
import { OrdersService } from './orders.service.js';

const APPROVABLE: readonly OrderStatus[] = [
  OrderStatus.PENDING,
  OrderStatus.CONFIRMED,
];

type ApprovedItems = Required<Pick<ApproveOrderDto, 'items'>>;

interface SalePart {
  items: SaleLineInputDto[];
  total: Decimal;
}

/**
 * Turns an order into sales, one per branch the units leave from. The
 * sales add up to the order's total to the paisa, and money already
 * received becomes their payments.
 */
@Injectable()
export class OrderApproval {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly payments: OrderPayments,
    private readonly sales: SalesService,
    private readonly stock: StockSupport,
    private readonly events: EventEmitter2,
  ) {}

  async approve(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: ApproveOrderDto,
  ): Promise<OrderDetailDto> {
    const row = await this.orders.load(id);
    assertApprovable(row);
    const approved: ApprovedItems = {
      items: dto.items ?? (await this.oldestUnits(scope, row)),
    };
    const branches = new Set(
      approved.items.flatMap((i) =>
        [...i.units, ...(i.gifts ?? [])].map((u) => u.branchId),
      ),
    );
    for (const branchId of branches) {
      await this.stock.ownBranch(scope, branchId, 'units');
    }

    const parts = split(row, approved);
    await this.assertNewUnits(row, approved);
    const [first] = parts.keys();
    parts.get(first)!.total = parts
      .get(first)!
      .total.plus(row.shippingCharge.toString());
    const payments = await this.spread(row, parts, dto.paymentMethodId);
    const address = (await this.orders.address(row)).slice(0, 1000);

    await this.sales.createAll(
      user,
      [...parts].map(([branchId, { items }]) => ({
        branchId,
        orderId: id,
        dto: {
          customerId: row.customerId,
          sellerId: dto.sellerId,
          items,
          shippingCost:
            branchId === first ? decimal(row.shippingCharge).toFixed(2) : '0',
          recipientName: row.recipientName,
          recipientPhone: row.recipientPhone,
          address,
          note: row.customerNote?.slice(0, 1000),
          payments: payments.get(branchId),
        },
      })),
      async (tx) => {
        const now = await this.orders.lock(tx, id);
        assertApprovable(now);
        if (now.updatedAt.getTime() !== row.updatedAt.getTime()) {
          throw new ConflictException(
            `${row.number} changed meanwhile; look at it again.`,
          );
        }
        // Its own units are free to leave now.
        await this.orders.release(tx, id);
        await this.orders.setStatus(tx, now, OrderStatus.APPROVED, user.id);
        await tx.orderPayment.updateMany({
          where: { id: { in: unbooked(now).map((p) => p.id) } },
          data: { bookedAt: new Date() },
        });
      },
    );
    this.events.emit(ORDER_STATUS_EVENT, {
      orderId: id,
      from: row.status,
      to: OrderStatus.APPROVED,
    } satisfies OrderStatusEvent);
    return this.orders.findById(id);
  }

  /**
   * Units for every line, oldest first, from the branch the order is set
   * aside in, else the selected one. Used devices are left for whoever
   * ordered them; the sale checks the counts of goods without serials.
   */
  private async oldestUnits(
    scope: BranchScope,
    row: OrderRow,
  ): Promise<ApprovedItemDto[]> {
    const branchId = row.branchId ?? scope.branchId;
    if (!branchId) {
      throw new BadRequestException(
        `${row.number} is not set aside in a branch: choose one, or send the units (items).`,
      );
    }
    const wanted = new Map<string, { sku: string; quantity: number }>();
    for (const item of row.items) {
      for (const goods of [
        item.preOwned ? null : item.variant,
        item.giftVariant,
      ]) {
        if (goods?.product.tracking !== TrackingMode.SERIAL) continue;
        const before = wanted.get(goods.id)?.quantity ?? 0;
        wanted.set(goods.id, {
          sku: goods.sku,
          quantity: before + item.quantity,
        });
      }
    }
    const serials = new Map<string, string[]>();
    for (const [variantId, { sku, quantity }] of wanted) {
      const units = await this.prisma.serialUnit.findMany({
        where: {
          variantId,
          branchId,
          status: SerialStatus.IN_STOCK,
          preOwned: null,
        },
        select: { serial: true },
        orderBy: [{ createdAt: 'asc' }, { serial: 'asc' }],
        take: quantity,
      });
      if (units.length < quantity) {
        throw new ConflictException(
          `${sku}: ${row.number} needs ${quantity}, the branch has ${units.length} in stock.`,
        );
      }
      serials.set(
        variantId,
        units.map((u) => u.serial),
      );
    }
    const take = (
      goods: { id: string; product: { tracking: TrackingMode } },
      quantity: number,
    ): ApprovedUnitDto[] =>
      goods.product.tracking === TrackingMode.SERIAL
        ? serials
            .get(goods.id)!
            .splice(0, quantity)
            .map((serial) => ({ branchId, serial }))
        : [{ branchId, quantity }];
    return row.items.map((item) => ({
      itemId: item.id,
      units: item.preOwned
        ? [{ branchId, serial: item.preOwned.serialUnit.serial }]
        : take(item.variant, item.quantity),
      ...(item.giftVariant && { gifts: take(item.giftVariant, item.quantity) }),
    }));
  }

  /** A used device goes only to whoever ordered that device. */
  private async assertNewUnits(
    row: OrderRow,
    dto: ApprovedItems,
  ): Promise<void> {
    const ordered = row.items.flatMap(
      (i) => i.preOwned?.serialUnit.serial ?? [],
    );
    const given = dto.items
      .flatMap((i) => [...i.units, ...(i.gifts ?? [])])
      .flatMap((u) => (u.serial ? [normalizeSerial(u.serial)] : []))
      .filter((serial) => !ordered.includes(serial));
    const used = await this.prisma.preOwned.findFirst({
      where: { serialUnit: { serial: { in: given } } },
      select: { serialUnit: { select: { serial: true } } },
    });
    if (used) {
      throw new BadRequestException(
        `Serial ${used.serialUnit.serial} is listed as a used device; the customer ordered a new one.`,
      );
    }
  }

  /** Money received, put towards the sales in turn. */
  private async spread(
    row: OrderRow,
    parts: Map<string, SalePart>,
    given?: string,
  ): Promise<Map<string, NonNullable<CreateSaleDto['payments']>>> {
    const result = new Map(
      [...parts.keys()].map((id) => [
        id,
        [] as NonNullable<CreateSaleDto['payments']>,
      ]),
    );
    const open = [...parts].map(([branchId, { total }]) => ({
      branchId,
      total,
    }));
    for (const payment of unbooked(row)) {
      const paymentMethodId = await this.payments.methodOf(payment, given);
      let left = decimal(payment.amount);
      for (const sale of open) {
        const amount = Decimal.min(left, sale.total);
        if (amount.lte(0)) continue;
        result.get(sale.branchId)!.push({
          paymentMethodId,
          amount: amount.toFixed(2),
          note: payment.transactionId ?? payment.tranId,
        });
        sale.total = sale.total.minus(amount);
        left = left.minus(amount);
      }
      if (left.gt(0)) {
        throw new ConflictException(
          `${left.toFixed(2)} more was received than ${row.number} comes to; refund a payment first.`,
        );
      }
    }
    return result;
  }
}

function assertApprovable(row: OrderRow): void {
  if (!APPROVABLE.includes(row.status)) {
    throw new ConflictException(
      `${row.number} is ${STATUS_LABELS[row.status].toLowerCase()}; only a placed or confirmed order can be approved.`,
    );
  }
}

/** The sale lines per branch. */
export function split(
  row: Pick<OrderRow, 'items'>,
  dto: ApprovedItems,
): Map<string, SalePart> {
  const byItem = new Map(dto.items.map((i) => [i.itemId, i]));
  if (
    byItem.size !== dto.items.length ||
    byItem.size !== row.items.length ||
    row.items.some((i) => !byItem.has(i.id))
  ) {
    throw new BadRequestException('Give the units of every line, once each.');
  }
  const parts = new Map<string, SalePart>();
  const add = (branchId: string, line: SaleLineInputDto, amount: Decimal) => {
    const part = parts.get(branchId) ?? { items: [], total: new Decimal(0) };
    part.items.push(line);
    part.total = part.total.plus(amount);
    parts.set(branchId, part);
  };
  for (const item of row.items) {
    const { units, gifts = [] } = byItem.get(item.id)!;
    const { sku } = item.variant;
    const device = item.preOwned?.serialUnit.serial;
    if (device && normalizeSerial(units[0].serial ?? '') !== device) {
      throw new BadRequestException(
        `${sku}: the customer ordered the used device with serial ${device}.`,
      );
    }
    if (count(units) !== item.quantity) {
      throw new BadRequestException(
        `${sku}: the order has ${item.quantity}, you gave ${count(units)}.`,
      );
    }
    if (gifts.length > 0 && !item.giftVariantId) {
      throw new BadRequestException(`${sku} has no gift.`);
    }
    if (count(gifts) > item.quantity) {
      throw new BadRequestException(
        `${sku}: at most ${item.quantity} gifts go with it.`,
      );
    }
    const weights = units.map((u) => new Decimal(u.quantity ?? 1));
    // The coupon's share comes off, so returns and reports see the real price.
    const goods = splitMoney(
      decimal(item.lineTotal).minus(decimal(item.couponDiscount)),
      weights,
    );
    const care = splitMoney(decimal(item.careCharge), weights);
    units.forEach((unit, u) => {
      const unitPrice = decimal(item.unitPrice);
      add(
        unit.branchId,
        {
          ...goodsOf(unit, item.variantId),
          unitPrice: unitPrice.toFixed(2),
          discountType: DiscountType.FIXED,
          discountValue: unitPrice.times(weights[u]).minus(goods[u]).toFixed(2),
          ...(item.carePlanName && {
            agreedCare: {
              id: item.carePlanId,
              name: item.carePlanName,
              charge: care[u].toFixed(2),
            },
          }),
        },
        sum([goods[u], care[u]]),
      );
    });
    for (const gift of gifts) {
      add(
        gift.branchId,
        { ...goodsOf(gift, item.giftVariantId!), kind: SaleItemKind.GIFT },
        new Decimal(0),
      );
    }
  }
  return parts;
}

const count = (units: ApprovedUnitDto[]) =>
  units.reduce((total, u) => total + (u.quantity ?? 1), 0);

const goodsOf = (unit: ApprovedUnitDto, variantId: string) => ({
  variantId,
  serial: unit.serial,
  quantity: unit.quantity ?? 1,
});
