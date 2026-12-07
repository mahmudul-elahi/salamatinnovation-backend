import { type Prisma, SaleItemKind } from '@prisma/client';
import { decimal } from '../../purchases/services/purchase-support.js';

type Money = Prisma.Decimal | string | number;

export interface SaleInvoiceItem {
  kind: SaleItemKind;
  variantId: string;
  serial: string | null;
  quantity: number;
  unitPrice: Money;
  discountAmount: Money;
  lineTotal: Money;
  carePlanName: string | null;
  careCharge: Money;
  warrantyUntil: Date | null;
  variant: { sku: string; name: string | null; product: { name: string } };
}

export interface SaleInvoiceRow {
  product: string;
  serials: string[];
  quantity: number;
  unitPrice: string;
  discount: string;
  total: string;
  carePlan: string | null;
  careCharge: string;
  warrantyUntil: Date | null;
  isGift: boolean;
}

/** Units of one variant sold on the same terms print as one line. */
export function saleInvoiceRows(items: SaleInvoiceItem[]): SaleInvoiceRow[] {
  const rows = new Map<string, SaleInvoiceRow>();
  const add = (a: string, b: Money) => decimal(a).plus(decimal(b)).toFixed(2);
  for (const item of items) {
    const isGift = item.kind === SaleItemKind.GIFT;
    const unitPrice = decimal(item.unitPrice).toFixed(2);
    const key = [item.variantId, unitPrice, item.carePlanName, isGift].join(
      '|',
    );
    const row = rows.get(key) ?? {
      product: `${item.variant.product.name}${item.variant.name ? ` ${item.variant.name}` : ''} (${item.variant.sku})`,
      serials: [],
      quantity: 0,
      unitPrice,
      discount: '0.00',
      total: '0.00',
      carePlan: item.carePlanName,
      careCharge: '0.00',
      warrantyUntil: item.warrantyUntil,
      isGift,
    };
    row.quantity += item.quantity;
    row.discount = add(row.discount, item.discountAmount);
    row.total = add(row.total, item.lineTotal);
    row.careCharge = add(row.careCharge, item.careCharge);
    if (item.serial) row.serials.push(item.serial);
    rows.set(key, row);
  }
  return [...rows.values()];
}
