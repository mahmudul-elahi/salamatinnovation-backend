import { randomUUID } from 'node:crypto';
import {
  DiscountType,
  DocPaymentStatus,
  DocumentType,
  PurchaseKind,
  ReturnCondition,
  SaleItemKind,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { paymentStatusFor } from '../../../src/modules/accounting/settlement/settlement.registry.js';
import { normalizeSerial } from '../../../src/modules/inventory/ledger/serials.js';
import { landedCosts } from '../../../src/modules/purchases/purchase-math.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { raiseSequence, sequenceNumber } from '../lib/sequences.js';

const ZERO = new Decimal(0);
const dec = (v: unknown) => new Decimal(String(v ?? 0) || 0).toDecimalPlaces(4);
const str = (d: Decimal) => d.toFixed(4);

/** Paid (or settled) against a total: never below 0 or above the total. */
function paidOf(paid: Decimal, total: Decimal) {
  const cap = total.abs();
  const amount = Decimal.min(Decimal.max(paid, ZERO), cap);
  // The app's own rule (Laravel's): nothing paid is due, even at 0.
  const status = paymentStatusFor(cap, amount);
  return { amount, status, clamped: !amount.eq(paid) };
}

const discountType = (t: string | null) =>
  t === 'percent'
    ? DiscountType.PERCENT
    : t === 'fixed'
      ? DiscountType.FIXED
      : null;

/** What a line's discount takes off (Laravel: percent of the line, or fixed). */
function lineDiscount(
  full: Decimal,
  type: DiscountType | null,
  value: Decimal,
) {
  if (!type || value.lte(0)) return ZERO;
  const off =
    type === DiscountType.PERCENT
      ? full.times(value).div(100).toDecimalPlaces(4)
      : value;
  return Decimal.min(off, full);
}

interface Lookups {
  branches: Map<string, string>;
  contacts: Map<string, string>;
  users: Map<string, string>;
  variants: Map<string, string>;
  units: Map<string, { id: string; cost: Decimal | null; mrp: string | null }>;
  warrantyDays: Map<string, number>;
  paid: Map<string, Decimal>;
}

/**
 * Laravel's sales, purchases and their returns, as documents to look up,
 * print, return against and claim warranty on. They post nothing: their
 * money and stock are already in the opening entries and opening stock,
 * and the day before the cut-over is locked, so they can't be changed.
 * Totals are Laravel's as printed; each line is worked out from its own
 * price and discount. Paid amounts are what Laravel recorded against each
 * document (transactions). Trade-ins (Laravel exchange lines) become
 * TRADE_IN lines and their EXCHANGE purchase. Deleted documents and lines
 * are left out. The numbers are kept, and each series continues after
 * the highest.
 */
export const historyStep: ImportStep = {
  name: 'history',
  description: 'sales, purchases and returns (no postings)',
  async run(ctx) {
    const look = await lookups(ctx);
    const saleLines = await sales(ctx, look);
    const purchaseLines = await purchases(ctx, look);
    await saleReturns(ctx, look, saleLines);
    await purchaseReturns(ctx, look, purchaseLines);
    for (const [type, table, prefix] of [
      [DocumentType.SALE, 'sale', 'PS-'],
      [DocumentType.PURCHASE, 'purchase', 'PP-'],
      [DocumentType.SALE_RETURN, 'saleReturn', 'SR-'],
      [DocumentType.PURCHASE_RETURN, 'purchaseReturn', 'PR-'],
    ] as const) {
      const delegate = ctx.prisma[table] as unknown as {
        aggregate(a: object): Promise<{ _max: { numberValue: number | null } }>;
      };
      const top = await delegate.aggregate({
        where: { number: { startsWith: prefix } },
        _max: { numberValue: true },
      });
      await raiseSequence(ctx.prisma, type, top._max.numberValue ?? 0);
    }
  },
};

async function lookups({
  prisma,
  legacy,
  ids,
}: ImportContext): Promise<Lookups> {
  const units = new Map(
    (
      await prisma.serialUnit.findMany({
        select: { id: true, serial: true, unitCost: true, mrp: true },
      })
    ).map((u) => [
      u.serial,
      {
        id: u.id,
        cost: u.unitCost ? dec(u.unitCost) : null,
        mrp: u.mrp?.toString() ?? null,
      },
    ]),
  );
  const warrantyDays = new Map(
    (
      await prisma.productVariant.findMany({
        select: { id: true, product: { select: { warrantyDays: true } } },
      })
    ).map((v) => [v.id, v.product.warrantyDays ?? 0]),
  );
  const paid = new Map<string, Decimal>();
  for (const t of await legacy.rows<{
    model_type: string;
    model_id: number;
    amount: string;
  }>(
    'SELECT model_type, model_id, SUM(amount) amount FROM transactions GROUP BY 1, 2',
  )) {
    const kind = t.model_type.split('\\').pop()!;
    paid.set(`${kind}|${t.model_id}`, dec(t.amount));
  }
  return {
    branches: await ids.of('tenants'),
    contacts: await ids.of('contacts'),
    users: await ids.of('users'),
    variants: await ids.of('product_variants'),
    units,
    warrantyDays,
    paid,
  };
}

const user = (look: Lookups, id: number | null) =>
  id ? (look.users.get(String(id)) ?? null) : null;

/** Writes rows in chunks. */
async function insert<T>(rows: T[], write: (chunk: T[]) => Promise<unknown>) {
  for (let i = 0; i < rows.length; i += 1000)
    await write(rows.slice(i, i + 1000));
}

interface LegacyDoc {
  id: number;
  contact_id: number | null;
  tenant_id: number;
  created_by: number | null;
  date: Date;
  invoice_number: number;
  full_invoice_number: string;
  sub_total: string;
  order_tax: string | null;
  shipping_cost: string | null;
  grand_total: string;
  status: string;
  created_at: Date | null;
}

/** sale legacy id + serial → sale item, for returns and trade-ins. */
type LineIndex = Map<
  string,
  { id: string; cost: Decimal; returned: number; quantity: number }
>;

async function sales(
  { prisma, legacy, ids, report }: ImportContext,
  look: Lookups,
): Promise<LineIndex> {
  const index: LineIndex = new Map();
  const done = await ids.of('sales');
  const pending = new Set(
    (
      await legacy.rows<{ v: number; s: string }>(
        'SELECT product_variant_id v, serial_number s FROM sale_product_temps',
      )
    ).map((t) => `${t.v}|${normalizeSerial(t.s)}`),
  );
  const items = new Map<number, Record<string, any>[]>();
  for (const i of await legacy.rows<Record<string, any>>(
    'SELECT * FROM sale_items WHERE deleted_at IS NULL ORDER BY id',
  )) {
    items.set(i.sale_id, [...(items.get(i.sale_id) ?? []), i]);
  }
  const heads: Prisma.SaleCreateManyInput[] = [];
  const lines: Prisma.SaleItemCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  let statusDiffers = 0;
  let clamped = 0;
  for (const s of await legacy.rows<LegacyDoc & Record<string, any>>(
    'SELECT * FROM sales WHERE deleted_at IS NULL ORDER BY id',
  )) {
    const branchId = look.branches.get(String(s.tenant_id));
    const customerId = look.contacts.get(String(s.contact_id));
    if (done.has(String(s.id))) {
      // Already in: only rebuild the line index for returns.
      continue;
    }
    if (!branchId || !customerId) {
      report.problem(
        'Sale of a shop or customer not imported: skipped',
        s.full_invoice_number,
      );
      continue;
    }
    const id = randomUUID();
    const day = date(s.date)!;
    let discountTotal = ZERO;
    let tradeInTotal = ZERO;
    let costTotal = ZERO;
    for (const [order, i] of (items.get(s.id) ?? []).entries()) {
      const variantId = look.variants.get(String(i.product_variant_id));
      if (!variantId) {
        report.problem(
          'Sale line of a variant not imported: left out',
          `${s.full_invoice_number}`,
        );
        continue;
      }
      const serial = i.serial_number
        ? normalizeSerial(String(i.serial_number)).slice(0, 100)
        : null;
      const unit = serial ? look.units.get(serial) : undefined;
      const quantity = Math.max(1, Number(i.quantity));
      const price = dec(i.unit_price);
      const full = price.times(quantity);
      const type = discountType(i.discount_type);
      const value = dec(i.discount_amount);
      const off = lineDiscount(full, type, value);
      const tradeIn = i.sale_type === 'exchange';
      const backorder = i.sale_type === 'product';
      const isPending =
        backorder &&
        serial !== null &&
        pending.has(`${i.product_variant_id}|${serial}`);
      const lineTotal = full.minus(off);
      const cost = unit?.cost ? unit.cost.times(quantity) : null;
      if (tradeIn) tradeInTotal = tradeInTotal.plus(lineTotal);
      else {
        discountTotal = discountTotal.plus(off);
        if (cost) costTotal = costTotal.plus(cost);
      }
      const days = look.warrantyDays.get(variantId) ?? 0;
      const lineId = randomUUID();
      lines.push({
        id: lineId,
        saleId: id,
        kind: tradeIn
          ? SaleItemKind.TRADE_IN
          : backorder
            ? SaleItemKind.BACKORDER
            : SaleItemKind.STOCK,
        variantId,
        serial: isPending ? null : serial,
        serialUnitId: isPending ? null : (unit?.id ?? null),
        pendingSerial: isPending ? serial : null,
        quantity,
        mrp: unit?.mrp ?? null,
        unitPrice: str(price),
        discountType: type,
        discountValue: str(value),
        discountAmount: str(off),
        lineTotal: str(lineTotal),
        cost: cost ? str(cost) : null,
        warrantyUntil:
          !tradeIn && days > 0
            ? new Date(day.getTime() + days * 86_400_000)
            : null,
        note: text(i.note, 500),
        sortOrder: order,
      });
      if (serial) {
        index.set(`${s.id}|${serial}`, {
          id: lineId,
          cost: cost ?? ZERO,
          returned: 0,
          quantity,
        });
      }
      if (serial && !unit && !isPending)
        report.count('sale lines whose serial is unknown');
    }
    const grandTotal = dec(s.grand_total);
    const pay = paidOf(look.paid.get(`Sale|${s.id}`) ?? ZERO, grandTotal);
    if (pay.clamped) clamped++;
    if (pay.status.toLowerCase() !== s.status) statusDiffers++;
    heads.push({
      id,
      number: s.full_invoice_number,
      numberValue:
        sequenceNumber(s.full_invoice_number) ?? Number(s.invoice_number),
      branchId,
      customerId,
      sellerId: user(look, s.seller_id),
      date: day,
      subTotal: str(dec(s.sub_total)),
      discountTotal: str(discountTotal),
      taxAmount: str(dec(s.order_tax)),
      shippingCost: str(dec(s.shipping_cost)),
      extraChargeName: text(s.additional_charge_name, 191),
      extraCharge: str(dec(s.additional_charge)),
      tradeInTotal: str(tradeInTotal),
      grandTotal: str(grandTotal),
      paidAmount: str(pay.amount),
      paymentStatus: pay.status,
      costTotal: str(costTotal),
      recipientName: text(s.recipient_name, 191),
      recipientPhone: text(s.recipient_phone, 30),
      address: text(s.address, 1000),
      couponCode: text(s.coupon_code, 50),
      couponDiscount: str(dec(s.coupon_amount)),
      createdById: user(look, s.created_by),
      createdAt: date(s.created_at) ?? undefined,
    });
    pairs.push([s.id, id]);
  }
  await insert(heads, (data) => prisma.sale.createMany({ data }));
  await insert(lines, (data) => prisma.saleItem.createMany({ data }));
  await ids.setMany('sales', pairs);
  report.count('sales', heads.length);
  report.count('sale lines', lines.length);
  if (statusDiffers) {
    report.problem(
      'Sales whose Laravel status disagrees with what was paid against them: status taken from the payments',
      `${statusDiffers} sale(s)`,
    );
  }
  if (clamped)
    report.problem(
      'Sales paid more than their total: paid set to the total',
      `${clamped}`,
    );
  return index;
}

async function purchases(
  { prisma, legacy, ids, report }: ImportContext,
  look: Lookups,
): Promise<LineIndex> {
  const index: LineIndex = new Map();
  const done = await ids.of('purchases');
  const saleMap = await ids.of('sales');
  // The sale an exchange purchase belongs to: same customer, day and serial.
  const tradeIns = new Map<string, number>();
  for (const t of await legacy.rows<{
    sale_id: number;
    contact_id: number;
    date: Date;
    serial_number: string;
  }>(`
    SELECT i.sale_id, s.contact_id, s.date, i.serial_number FROM sale_items i JOIN sales s ON s.id = i.sale_id
    WHERE i.sale_type = 'exchange' AND i.deleted_at IS NULL AND s.deleted_at IS NULL`)) {
    tradeIns.set(
      `${t.contact_id}|${date(t.date)?.toISOString()}|${normalizeSerial(t.serial_number)}`,
      t.sale_id,
    );
  }
  const items = new Map<number, Record<string, any>[]>();
  for (const i of await legacy.rows<Record<string, any>>(
    'SELECT * FROM purchase_items WHERE deleted_at IS NULL ORDER BY id',
  )) {
    items.set(i.purchase_id, [...(items.get(i.purchase_id) ?? []), i]);
  }
  const heads: Prisma.PurchaseCreateManyInput[] = [];
  const lines: Prisma.PurchaseItemCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  let clamped = 0;
  for (const p of await legacy.rows<LegacyDoc & Record<string, any>>(
    'SELECT * FROM purchases WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(p.id))) continue;
    const branchId = look.branches.get(String(p.tenant_id));
    const supplierId = look.contacts.get(String(p.contact_id));
    if (!branchId || !supplierId) {
      report.problem(
        'Purchase of a shop or supplier not imported: skipped',
        p.full_invoice_number,
      );
      continue;
    }
    const id = randomUUID();
    const day = date(p.date)!;
    const own = (items.get(p.id) ?? []).filter((i) =>
      look.variants.has(String(i.product_variant_id)),
    );
    if (own.length < (items.get(p.id) ?? []).length) {
      report.problem(
        'Purchase line of a variant not imported: left out',
        p.full_invoice_number,
      );
    }
    const grandTotal = dec(p.grand_total);
    const priced = own.map((i) => ({
      unitPrice: dec(i.unit_price),
      quantity: Math.max(1, Number(i.quantity)),
    }));
    const landed = priced.length
      ? landedCosts(priced, Decimal.max(grandTotal, ZERO))
      : [];
    let saleLegacy: number | undefined;
    for (const [order, i] of own.entries()) {
      const serial = i.serial_number
        ? normalizeSerial(String(i.serial_number)).slice(0, 100)
        : null;
      const unit = serial ? look.units.get(serial) : undefined;
      if (i.purchase_type === 'exchange' && serial) {
        saleLegacy ??= tradeIns.get(
          `${p.contact_id}|${day.toISOString()}|${serial}`,
        );
      }
      const lineId = randomUUID();
      lines.push({
        id: lineId,
        purchaseId: id,
        variantId: look.variants.get(String(i.product_variant_id))!,
        serialUnitId: unit?.id ?? null,
        quantity: priced[order]!.quantity,
        unitPrice: str(priced[order]!.unitPrice),
        landedCost: str(landed[order]!),
        note: text(i.note, 500),
        sortOrder: order,
      });
      if (serial) {
        index.set(`${p.id}|${serial}`, {
          id: lineId,
          cost: landed[order]!,
          returned: 0,
          quantity: priced[order]!.quantity,
        });
      }
    }
    const saleId = saleLegacy ? saleMap.get(String(saleLegacy)) : undefined;
    const exchange = own.some((i) => i.purchase_type === 'exchange');
    if (exchange && !saleId) {
      report.problem(
        'Exchange purchase whose sale was not found: kept as a normal purchase',
        p.full_invoice_number,
      );
    }
    const pay = paidOf(look.paid.get(`Purchase|${p.id}`) ?? ZERO, grandTotal);
    if (pay.clamped) clamped++;
    const type = discountType(p.discount_type);
    const value = dec(p.discount_amount);
    heads.push({
      id,
      number: p.full_invoice_number,
      numberValue:
        sequenceNumber(p.full_invoice_number) ?? Number(p.invoice_number),
      kind: exchange && saleId ? PurchaseKind.EXCHANGE : PurchaseKind.NORMAL,
      branchId,
      supplierId,
      saleId: exchange && saleId ? saleId : null,
      date: day,
      subTotal: str(dec(p.sub_total)),
      discountType: type,
      discountValue: str(value),
      discountAmount: str(lineDiscount(dec(p.sub_total), type, value)),
      taxAmount: str(dec(p.order_tax)),
      shippingCost: str(dec(p.shipping_cost)),
      grandTotal: str(Decimal.max(grandTotal, ZERO)),
      paidAmount: str(pay.amount),
      paymentStatus: pay.status,
      createdById: user(look, p.created_by),
      createdAt: date(p.created_at) ?? undefined,
    });
    pairs.push([p.id, id]);
  }
  await insert(heads, (data) => prisma.purchase.createMany({ data }));
  await insert(lines, (data) => prisma.purchaseItem.createMany({ data }));
  await ids.setMany('purchases', pairs);
  report.count('purchases', heads.length);
  report.count('purchase lines', lines.length);
  if (clamped)
    report.problem(
      'Purchases paid more than their total: paid set to the total',
      `${clamped}`,
    );
  return index;
}

async function saleReturns(
  { prisma, legacy, ids, report }: ImportContext,
  look: Lookups,
  saleLines: LineIndex,
) {
  const done = await ids.of('sale_returns');
  const items = new Map<number, Record<string, any>[]>();
  for (const i of await legacy.rows<Record<string, any>>(
    'SELECT * FROM sale_return_items WHERE deleted_at IS NULL ORDER BY id',
  )) {
    items.set(i.sale_return_id, [...(items.get(i.sale_return_id) ?? []), i]);
  }
  const heads: Prisma.SaleReturnCreateManyInput[] = [];
  const lines: Prisma.SaleReturnItemCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  for (const r of await legacy.rows<LegacyDoc>(
    'SELECT * FROM sale_returns WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(r.id))) continue;
    const branchId = look.branches.get(String(r.tenant_id));
    const customerId = look.contacts.get(String(r.contact_id));
    if (!branchId || !customerId) {
      report.problem(
        'Sale return of a shop or customer not imported: skipped',
        r.full_invoice_number,
      );
      continue;
    }
    const id = randomUUID();
    for (const [order, i] of (items.get(r.id) ?? []).entries()) {
      const variantId = look.variants.get(String(i.product_variant_id));
      if (!variantId) continue;
      const serial = i.serial_number
        ? normalizeSerial(String(i.serial_number)).slice(0, 100)
        : null;
      const unit = serial ? look.units.get(serial) : undefined;
      const quantity = Math.max(1, Number(i.quantity));
      const line = serial ? saleLines.get(`${i.sale_id}|${serial}`) : undefined;
      const linked =
        line && line.returned + quantity <= line.quantity ? line : undefined;
      if (linked) linked.returned += quantity;
      else if (line)
        report.problem(
          'Returned more than was sold on the line: not linked',
          `${r.full_invoice_number} ${serial}`,
        );
      const full = dec(i.unit_price).times(quantity);
      const off = lineDiscount(
        full,
        discountType(i.discount_type),
        dec(i.discount_amount),
      );
      lines.push({
        id: randomUUID(),
        returnId: id,
        saleItemId: linked?.id ?? null,
        variantId,
        serialUnitId: unit?.id ?? null,
        quantity,
        condition: ReturnCondition.RESELLABLE,
        lineTotal: str(full.minus(off)),
        cost: str(linked?.cost ?? unit?.cost?.times(quantity) ?? ZERO),
        note: text(i.note, 500),
        sortOrder: order,
      });
    }
    const grandTotal = Decimal.max(dec(r.grand_total), ZERO);
    const settled = paidOf(
      look.paid.get(`SaleReturn|${r.id}`) ?? ZERO,
      grandTotal,
    );
    heads.push({
      id,
      number: r.full_invoice_number,
      numberValue:
        sequenceNumber(r.full_invoice_number) ?? Number(r.invoice_number),
      branchId,
      customerId,
      date: date(r.date)!,
      subTotal: str(dec(r.sub_total)),
      taxAmount: str(dec(r.order_tax)),
      shippingCost: str(dec(r.shipping_cost)),
      grandTotal: str(grandTotal),
      settledAmount: str(settled.amount),
      paymentStatus: settled.status,
      createdById: user(look, r.created_by),
      createdAt: date(r.created_at) ?? undefined,
    });
    pairs.push([r.id, id]);
  }
  await insert(heads, (data) => prisma.saleReturn.createMany({ data }));
  await insert(lines, (data) => prisma.saleReturnItem.createMany({ data }));
  await ids.setMany('sale_returns', pairs);
  await markReturned(prisma, 'sale_items', saleLines);
  report.count('sale returns', heads.length);
  report.count('sale return lines', lines.length);
}

async function purchaseReturns(
  { prisma, legacy, ids, report }: ImportContext,
  look: Lookups,
  purchaseLines: LineIndex,
) {
  const done = await ids.of('purchase_returns');
  const items = new Map<number, Record<string, any>[]>();
  for (const i of await legacy.rows<Record<string, any>>(
    'SELECT * FROM purchase_return_items WHERE deleted_at IS NULL ORDER BY id',
  )) {
    items.set(i.purchase_return_id, [
      ...(items.get(i.purchase_return_id) ?? []),
      i,
    ]);
  }
  const heads: Prisma.PurchaseReturnCreateManyInput[] = [];
  const lines: Prisma.PurchaseReturnItemCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  for (const r of await legacy.rows<LegacyDoc & Record<string, any>>(
    'SELECT * FROM purchase_returns WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (done.has(String(r.id))) continue;
    const branchId = look.branches.get(String(r.tenant_id));
    const supplierId = look.contacts.get(String(r.contact_id));
    if (!branchId || !supplierId) {
      report.problem(
        'Purchase return of a shop or supplier not imported: skipped',
        r.full_invoice_number,
      );
      continue;
    }
    const id = randomUUID();
    for (const [order, i] of (items.get(r.id) ?? []).entries()) {
      const variantId = look.variants.get(String(i.product_variant_id));
      if (!variantId) continue;
      const serial = i.serial_number
        ? normalizeSerial(String(i.serial_number)).slice(0, 100)
        : null;
      const unit = serial ? look.units.get(serial) : undefined;
      const quantity = Math.max(1, Number(i.quantity));
      const line = serial
        ? purchaseLines.get(`${i.purchase_id}|${serial}`)
        : undefined;
      const linked =
        line && line.returned + quantity <= line.quantity ? line : undefined;
      if (linked) linked.returned += quantity;
      lines.push({
        id: randomUUID(),
        returnId: id,
        purchaseItemId: linked?.id ?? null,
        variantId,
        serialUnitId: unit?.id ?? null,
        quantity,
        unitPrice: str(dec(i.unit_price)),
        cost: str(
          linked?.cost ??
            unit?.cost?.times(quantity) ??
            dec(i.unit_price).times(quantity),
        ),
        note: text(i.note, 500),
        sortOrder: order,
      });
    }
    const grandTotal = Decimal.max(dec(r.grand_total), ZERO);
    const settled = paidOf(
      look.paid.get(`PurchaseReturn|${r.id}`) ?? ZERO,
      grandTotal,
    );
    const type = discountType(r.discount_type);
    const value = dec(r.discount_amount);
    heads.push({
      id,
      number: r.full_invoice_number,
      numberValue:
        sequenceNumber(r.full_invoice_number) ?? Number(r.invoice_number),
      branchId,
      supplierId,
      date: date(r.date)!,
      subTotal: str(dec(r.sub_total)),
      discountType: type,
      discountValue: str(value),
      discountAmount: str(lineDiscount(dec(r.sub_total), type, value)),
      taxAmount: str(dec(r.order_tax)),
      shippingCost: str(dec(r.shipping_cost)),
      grandTotal: str(grandTotal),
      settledAmount: str(settled.amount),
      paymentStatus: settled.status,
      createdById: user(look, r.created_by),
      createdAt: date(r.created_at) ?? undefined,
    });
    pairs.push([r.id, id]);
  }
  await insert(heads, (data) => prisma.purchaseReturn.createMany({ data }));
  await insert(lines, (data) => prisma.purchaseReturnItem.createMany({ data }));
  await ids.setMany('purchase_returns', pairs);
  await markReturned(prisma, 'purchase_items', purchaseLines);
  report.count('purchase returns', heads.length);
  report.count('purchase return lines', lines.length);
}

/** Sets returnedQty on the lines returns were linked to. */
async function markReturned(
  prisma: ImportContext['prisma'],
  table: 'sale_items' | 'purchase_items',
  index: LineIndex,
) {
  const rows = [...index.values()].filter((l) => l.returned > 0);
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const values = chunk.map((r) => `('${r.id}', ${r.returned})`).join(', ');
    await prisma.$executeRawUnsafe(
      `UPDATE ${table} t SET "returnedQty" = v.q FROM (VALUES ${values}) AS v(id, q) WHERE t.id = v.id::text`,
    );
  }
}
