import { Injectable } from '@nestjs/common';
import { SerialStatus } from '@prisma/client';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { costText } from '../dto/common.dto.js';
import type { SerialEventPartyDto, SerialPartyDto } from '../dto/serial.dto.js';

export interface UnitDeal {
  supplier: SerialPartyDto | null;
  customer: SerialPartyDto | null;
  salePrice: string | null;
}

export interface EventDeal {
  party: SerialEventPartyDto | null;
  price: string | null;
}

export const NO_DEAL: EventDeal = { party: null, price: null };

interface EventRef {
  id: string;
  serialUnitId: string;
  sourceType: string | null;
  sourceId: string | null;
}

const contact = { select: { id: true, name: true } } as const;

/**
 * Who serial units were bought from and sold to, and for how much. Suppliers
 * are named to people who read contacts or purchases, customers and sale
 * prices to those who read contacts or sales, and what we paid only to
 * holders of inventory:costs.
 */
@Injectable()
export class SerialParties {
  constructor(private readonly prisma: PrismaService) {}

  async ofUnits(
    user: AuthenticatedUser,
    units: { id: string; status: SerialStatus }[],
  ): Promise<Map<string, UnitDeal>> {
    const see = visible(user);
    const ids = units.map((u) => u.id);
    const sold = units
      .filter((u) => u.status === SerialStatus.SOLD)
      .map((u) => u.id);
    const [bought, sales] = await Promise.all([
      see.suppliers && ids.length > 0
        ? this.prisma.purchaseItem.findMany({
            where: { serialUnitId: { in: ids }, purchase: { deletedAt: null } },
            select: {
              serialUnitId: true,
              purchase: { select: { boughtFrom: true, supplier: contact } },
            },
            orderBy: { purchase: { createdAt: 'asc' } },
          })
        : [],
      see.customers && sold.length > 0
        ? this.prisma.saleItem.findMany({
            where: { serialUnitId: { in: sold }, sale: { deletedAt: null } },
            select: {
              serialUnitId: true,
              lineTotal: true,
              sale: { select: { customer: contact } },
            },
            orderBy: { sale: { createdAt: 'asc' } },
          })
        : [],
    ]);
    // A unit can be bought and sold more than once: the last one counts.
    const suppliers = new Map(
      bought.map((i) => [i.serialUnitId, sellerOf(i.purchase)]),
    );
    const customers = new Map(sales.map((i) => [i.serialUnitId, i]));
    return new Map(
      ids.map((id) => {
        const sale = customers.get(id);
        return [
          id,
          {
            supplier: suppliers.get(id) ?? null,
            customer: sale?.sale.customer ?? null,
            salePrice: moneyText(sale?.lineTotal),
          },
        ];
      }),
    );
  }

  async ofEvents(
    user: AuthenticatedUser,
    events: EventRef[],
  ): Promise<Map<string, EventDeal>> {
    const see = visible(user);
    const of = (type: string) => {
      const rows = events.filter((e) => e.sourceType === type && e.sourceId);
      return {
        documents: [...new Set(rows.map((e) => e.sourceId!))],
        units: [...new Set(rows.map((e) => e.serialUnitId))],
        any: rows.length > 0,
      };
    };
    const purchases = of('PURCHASE');
    const purchaseReturns = of('PURCHASE_RETURN');
    const sales = of('SALE');
    const saleReturns = of('SALE_RETURN');
    const [bought, sentBack, sold, broughtBack] = await Promise.all([
      see.suppliers && purchases.any
        ? this.prisma.purchaseItem.findMany({
            where: {
              purchaseId: { in: purchases.documents },
              serialUnitId: { in: purchases.units },
            },
            select: {
              purchaseId: true,
              serialUnitId: true,
              landedCost: true,
              purchase: { select: { boughtFrom: true, supplier: contact } },
            },
          })
        : [],
      see.suppliers && purchaseReturns.any
        ? this.prisma.purchaseReturnItem.findMany({
            where: {
              returnId: { in: purchaseReturns.documents },
              serialUnitId: { in: purchaseReturns.units },
            },
            select: {
              returnId: true,
              serialUnitId: true,
              unitPrice: true,
              return: { select: { supplier: contact } },
            },
          })
        : [],
      see.customers && sales.any
        ? this.prisma.saleItem.findMany({
            where: {
              saleId: { in: sales.documents },
              serialUnitId: { in: sales.units },
            },
            select: {
              saleId: true,
              serialUnitId: true,
              lineTotal: true,
              sale: { select: { customer: contact } },
            },
          })
        : [],
      see.customers && saleReturns.any
        ? this.prisma.saleReturnItem.findMany({
            where: {
              returnId: { in: saleReturns.documents },
              serialUnitId: { in: saleReturns.units },
            },
            select: {
              returnId: true,
              serialUnitId: true,
              lineTotal: true,
              return: { select: { customer: contact } },
            },
          })
        : [],
    ]);
    const deals = new Map<string, EventDeal>();
    const add = (
      source: string,
      sourceId: string,
      unitId: string | null,
      kind: SerialEventPartyDto['kind'],
      party: SerialPartyDto | null,
      price: string | null,
    ) =>
      deals.set(`${source}:${sourceId}:${unitId}`, {
        party: party && { kind, ...party },
        price,
      });
    for (const i of bought) {
      add(
        'PURCHASE',
        i.purchaseId,
        i.serialUnitId,
        'SUPPLIER',
        sellerOf(i.purchase),
        see.costs ? costText(i.landedCost) : null,
      );
    }
    for (const i of sentBack) {
      add(
        'PURCHASE_RETURN',
        i.returnId,
        i.serialUnitId,
        'SUPPLIER',
        i.return.supplier,
        see.costs ? costText(i.unitPrice) : null,
      );
    }
    for (const i of sold) {
      add(
        'SALE',
        i.saleId,
        i.serialUnitId,
        'CUSTOMER',
        i.sale.customer,
        moneyText(i.lineTotal),
      );
    }
    for (const i of broughtBack) {
      add(
        'SALE_RETURN',
        i.returnId,
        i.serialUnitId,
        'CUSTOMER',
        i.return.customer,
        moneyText(i.lineTotal),
      );
    }
    return new Map(
      events.map((e) => [
        e.id,
        deals.get(`${e.sourceType}:${e.sourceId}:${e.serialUnitId}`) ?? NO_DEAL,
      ]),
    );
  }
}

const visible = (user: AuthenticatedUser) => {
  const contacts = hasPermission(user, 'contacts:read');
  return {
    suppliers: contacts || hasPermission(user, 'purchases:read'),
    customers: contacts || hasPermission(user, 'sales:read'),
    costs: hasPermission(user, 'inventory:costs'),
  };
};

/** The supplier, or the name typed on a purchase without an invoice. */
const sellerOf = (purchase: {
  supplier: { id: string; name: string } | null;
  boughtFrom: string | null;
}): SerialPartyDto | null =>
  purchase.supplier ??
  (purchase.boughtFrom ? { id: null, name: purchase.boughtFrom } : null);
