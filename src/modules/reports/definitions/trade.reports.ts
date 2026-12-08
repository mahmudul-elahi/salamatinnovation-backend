import { DocPaymentStatus, Prisma, PurchaseKind } from '@prisma/client';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import {
  count,
  date,
  money,
  type ReportColumn,
  type ReportDefinition,
  status,
  text,
} from '../report-definition.js';
import { type FilterName, PERIOD } from '../report-filters.js';
import {
  contains,
  inPeriod,
  isIn,
  productMatches,
  where,
} from '../report-sql.js';

const STATUSES = Object.values(DocPaymentStatus);
const NEWEST: ReportDefinition['order'] = [
  ['date', 'desc'],
  ['sequence', 'desc'],
];

const documentColumns = (
  party: string,
  paid: string,
  extra: ReportColumn[] = [],
): ReportColumn[] => [
  date('date', 'Date', { always: true }),
  text('number', 'Invoice', { always: true, weight: 1.2 }),
  text('party', party, { always: true, weight: 2 }),
  ...extra,
  text('paymentMethod', 'Payment method', { weight: 1.3 }),
  text('branch', 'Branch', { weight: 1.3 }),
  text('createdBy', 'Created by', { weight: 1.3 }),
  status('status', 'Status', { weight: 1.2 }),
  count('quantity', 'Items', { total: true, weight: 0.7 }),
  money('total', 'Total', { total: true, always: true, weight: 1.4 }),
  money('paid', paid, { total: true, weight: 1.4 }),
  money('due', 'Due', { total: true, always: true, weight: 1.4 }),
];

const documentFilters = (...extra: FilterName[]): FilterName[] => [
  ...PERIOD,
  'search',
  'branchId',
  'paymentMethodId',
  'createdById',
  'status',
  'brandId',
  ...extra,
];

/** Payments that settled a document (`documents` is an SQL condition on allocation `a`). */
const payments = (documents: string) =>
  Prisma.raw(`FROM payment_allocations a
    JOIN payments y ON y.id = a."paymentId" AND y.status = 'POSTED'
    JOIN payment_methods m ON m.id = y."paymentMethodId"
    WHERE ${documents}`);

/** Refunds of a return `d`. */
export const refunds = (table: string) =>
  Prisma.raw(`FROM ${table} y
    JOIN payment_methods m ON m.id = y."paymentMethodId"
    WHERE y."returnId" = d.id AND y.status = 'POSTED'`);

export const methodNames = (from: Prisma.Sql) =>
  Prisma.sql`(SELECT STRING_AGG(DISTINCT m.name, ', ') ${from})`;

export const paidWith = (from: Prisma.Sql, ids: string[] | undefined) =>
  ids && Prisma.sql`EXISTS (SELECT 1 ${from} AND ${isIn('m.id', ids)})`;

const hasBrand = (table: string, key: string, ids: string[] | undefined) =>
  ids &&
  Prisma.sql`EXISTS (
    SELECT 1 FROM ${Prisma.raw(table)} i
    JOIN product_variants v ON v.id = i."variantId"
    JOIN products p ON p.id = v."productId"
    WHERE i.${Prisma.raw(`"${key}"`)} = d.id AND ${isIn('p."brandId"', ids)!})`;

// A trade-in worth more than the goods is paid out on its own purchase.
export const salePayments = payments(
  `((a."documentType" = 'SALE' AND a."documentId" = d.id)
    OR (a."documentType" = 'PURCHASE' AND a."documentId" IN (
      SELECT x.id FROM purchases x WHERE x."saleId" = d.id AND x."deletedAt" IS NULL)))`,
);

const sales: ReportDefinition = {
  key: 'sales',
  title: 'Sales',
  group: 'Trade',
  permission: 'sales:read',
  statement: true,
  columns: documentColumns('Customer', 'Received', [
    text('seller', 'Seller', { weight: 1.3 }),
  ]),
  filters: documentFilters('customerId', 'sellerId'),
  statuses: STATUSES,
  order: NEWEST,
  // Below 0 when the trade-in was worth more: then "received" is too.
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT d.id, d.date, d."numberValue" AS sequence, d.number,
      c.name AS party, s.name AS seller, b.name AS branch,
      u.name AS "createdBy", d."paymentStatus"::text AS status,
      ${methodNames(salePayments)} AS "paymentMethod",
      (SELECT COALESCE(SUM(i.quantity), 0)::int FROM sale_items i
        WHERE i."saleId" = d.id AND i.kind <> 'TRADE_IN') AS quantity,
      d."grandTotal" AS total,
      SIGN(d."grandTotal") * d."paidAmount" AS paid,
      d."grandTotal" - SIGN(d."grandTotal") * d."paidAmount" AS due
    FROM sales d
    JOIN contacts c ON c.id = d."customerId"
    JOIN branches b ON b.id = d."branchId"
    LEFT JOIN users s ON s.id = d."sellerId"
    LEFT JOIN users u ON u.id = d."createdById"
    WHERE ${where(
      Prisma.sql`d."deletedAt" IS NULL`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      contains(f.search, 'd.number', 'c.name', 'c.phone'),
      isIn('d."customerId"', f.customerId),
      isIn('d."sellerId"', f.sellerId),
      isIn('d."createdById"', f.createdById),
      isIn('d."paymentStatus"', f.status),
      paidWith(salePayments, f.paymentMethodId),
      hasBrand('sale_items', 'saleId', f.brandId),
    )}`,
};

const purchasePayments = payments(
  `a."documentType" = 'PURCHASE' AND a."documentId" = d.id`,
);

const KINDS: Record<string, string> = {
  [PurchaseKind.NORMAL]: 'Supplier',
  [PurchaseKind.UNRECORDED]: 'Unrecorded',
  [PurchaseKind.EXCHANGE]: 'Trade-in',
};

const purchases: ReportDefinition = {
  key: 'purchases',
  title: 'Purchases',
  group: 'Trade',
  permission: 'purchases:read',
  statement: true,
  columns: documentColumns('Supplier', 'Paid', [
    text('kind', 'Type', { map: (kind) => KINDS[kind] ?? kind }),
  ]),
  filters: documentFilters('supplierId'),
  statuses: STATUSES,
  order: NEWEST,
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT d.id, d.date, d."numberValue" AS sequence, d.number,
      COALESCE(c.name, d."boughtFrom") AS party, d.kind::text AS kind,
      b.name AS branch, u.name AS "createdBy",
      d."paymentStatus"::text AS status,
      COALESCE(o.name, ${methodNames(purchasePayments)}) AS "paymentMethod",
      (SELECT COALESCE(SUM(i.quantity), 0)::int FROM purchase_items i
        WHERE i."purchaseId" = d.id) AS quantity,
      d."grandTotal" AS total, d."paidAmount" AS paid,
      d."grandTotal" - d."paidAmount" AS due
    FROM purchases d
    JOIN branches b ON b.id = d."branchId"
    LEFT JOIN contacts c ON c.id = d."supplierId"
    LEFT JOIN payment_methods o ON o.id = d."paymentMethodId"
    LEFT JOIN users u ON u.id = d."createdById"
    WHERE ${where(
      Prisma.sql`d."deletedAt" IS NULL`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      contains(
        f.search,
        'd.number',
        'd."supplierRef"',
        'd."boughtFrom"',
        'c.name',
        'c.phone',
      ),
      isIn('d."supplierId"', f.supplierId),
      isIn('d."createdById"', f.createdById),
      isIn('d."paymentStatus"', f.status),
      f.paymentMethodId &&
        Prisma.sql`${isIn('o.id', f.paymentMethodId)!} OR ${paidWith(purchasePayments, f.paymentMethodId)!}`,
      hasBrand('purchase_items', 'purchaseId', f.brandId),
    )}`,
};

/** Goods customers brought back, or sent back to suppliers: the same shape. */
const returns = (
  report: Pick<ReportDefinition, 'key' | 'title' | 'permission'>,
  party: 'customer' | 'supplier',
  table: 'sale_return' | 'purchase_return',
): ReportDefinition => {
  const settled = refunds(`${table}_settlements`);
  return {
    ...report,
    group: 'Trade',
    statement: true,
    columns: documentColumns(
      party === 'customer' ? 'Customer' : 'Supplier',
      'Refunded or deducted',
    ),
    filters: documentFilters(`${party}Id`),
    statuses: STATUSES,
    order: NEWEST,
    query: ({ filters: f, branches }) => Prisma.sql`
      SELECT d.id, d.date, d."numberValue" AS sequence, d.number,
        c.name AS party, b.name AS branch, u.name AS "createdBy",
        d."paymentStatus"::text AS status,
        ${methodNames(settled)} AS "paymentMethod",
        (SELECT COALESCE(SUM(i.quantity), 0)::int
          FROM ${Prisma.raw(`${table}_items`)} i
          WHERE i."returnId" = d.id) AS quantity,
        d."grandTotal" AS total, d."settledAmount" AS paid,
        d."grandTotal" - d."settledAmount" AS due
      FROM ${Prisma.raw(`${table}s`)} d
      JOIN contacts c ON c.id = d.${Prisma.raw(`"${party}Id"`)}
      JOIN branches b ON b.id = d."branchId"
      LEFT JOIN users u ON u.id = d."createdById"
      WHERE ${where(
        Prisma.sql`d."deletedAt" IS NULL`,
        AccountingSupport.sql(branches, 'd'),
        inPeriod('d.date', f),
        contains(f.search, 'd.number', 'c.name', 'c.phone'),
        isIn('c.id', f[`${party}Id`]),
        isIn('d."createdById"', f.createdById),
        isIn('d."paymentStatus"', f.status),
        paidWith(settled, f.paymentMethodId),
        hasBrand(`${table}_items`, 'returnId', f.brandId),
      )}`,
  };
};

/** What was sold, added up by product, brand or category. */
const salesBy = (
  key: string,
  title: string,
  label: string,
  id: string,
  name: string,
): ReportDefinition => ({
  key,
  title,
  group: 'Trade',
  permission: 'sales:read',
  columns: [
    text('name', label, { always: true, weight: 4 }),
    count('quantity', 'Sold', { total: true, always: true }),
    count('returned', 'Returned since', { total: true }),
    money('total', 'Total sales', { total: true, always: true, weight: 1.5 }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'customerId',
    'sellerId',
    'productId',
    'brandId',
    'categoryId',
  ],
  order: [
    ['total', 'desc'],
    ['name', 'asc'],
  ],
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT ${Prisma.raw(id)} AS id, ${Prisma.raw(name)} AS name,
      SUM(i.quantity)::int AS quantity, SUM(i."returnedQty")::int AS returned,
      SUM(i."lineTotal") AS total
    FROM sale_items i
    JOIN sales d ON d.id = i."saleId"
    JOIN product_variants v ON v.id = i."variantId"
    JOIN products p ON p.id = v."productId"
    JOIN categories g ON g.id = p."categoryId"
    LEFT JOIN brands r ON r.id = p."brandId"
    WHERE ${where(
      Prisma.sql`d."deletedAt" IS NULL AND i.kind <> 'TRADE_IN'`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      isIn('d."customerId"', f.customerId),
      isIn('d."sellerId"', f.sellerId),
      contains(f.search, name),
      productMatches(f),
    )}
    GROUP BY 1, 2`,
});

const suppliers: ReportDefinition = {
  key: 'suppliers',
  title: 'Suppliers',
  group: 'Trade',
  permission: 'purchases:read',
  columns: [
    text('name', 'Supplier', { always: true, weight: 2 }),
    text('business', 'Business', { weight: 1.6 }),
    text('phone', 'Phone', { weight: 1.5 }),
    count('purchases', 'Purchases', { total: true }),
    money('total', 'Purchased', { total: true, always: true, weight: 1.4 }),
    money('paid', 'Paid', { total: true, weight: 1.4 }),
    money('due', 'Due', { total: true, always: true, weight: 1.4 }),
    money('returned', 'Returned', { total: true, weight: 1.4 }),
    money('refunded', 'Refunded or deducted', { total: true, weight: 1.4 }),
    money('refundDue', 'Refund due', { total: true, weight: 1.4 }),
  ],
  filters: [...PERIOD, 'search', 'branchId', 'supplierId'],
  order: [['name', 'asc']],
  query: ({ filters: f, branches }) => {
    const documents = where(
      Prisma.sql`d."deletedAt" IS NULL AND d."supplierId" IS NOT NULL`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
    );
    return Prisma.sql`
      SELECT c.id, c.name, c."businessName" AS business, c.phone,
        SUM(t.purchases)::int AS purchases,
        SUM(t.total) AS total, SUM(t.paid) AS paid,
        SUM(t.total - t.paid) AS due,
        SUM(t.returned) AS returned, SUM(t.refunded) AS refunded,
        SUM(t.returned - t.refunded) AS "refundDue"
      FROM (
        SELECT d."supplierId", 1 AS purchases, d."grandTotal" AS total,
          d."paidAmount" AS paid, 0 AS returned, 0 AS refunded
        FROM purchases d WHERE ${documents}
        UNION ALL
        SELECT d."supplierId", 0, 0, 0, d."grandTotal", d."settledAmount"
        FROM purchase_returns d WHERE ${documents}
      ) t
      JOIN contacts c ON c.id = t."supplierId"
      WHERE ${where(
        contains(f.search, 'c.name', 'c.phone', 'c."businessName"'),
        isIn('c.id', f.supplierId),
      )}
      GROUP BY c.id`;
  },
};

export const TRADE_REPORTS: ReportDefinition[] = [
  sales,
  returns(
    {
      key: 'sale-returns',
      title: 'Sale returns',
      permission: 'sale_returns:read',
    },
    'customer',
    'sale_return',
  ),
  purchases,
  returns(
    {
      key: 'purchase-returns',
      title: 'Purchase returns',
      permission: 'purchase_returns:read',
    },
    'supplier',
    'purchase_return',
  ),
  salesBy('sales-by-product', 'Sales by product', 'Product', 'p.id', 'p.name'),
  salesBy(
    'sales-by-brand',
    'Sales by brand',
    'Brand',
    `COALESCE(r.id, 'none')`,
    `COALESCE(r.name, 'No brand')`,
  ),
  salesBy(
    'sales-by-category',
    'Sales by category',
    'Category',
    'g.id',
    'g.name',
  ),
  suppliers,
];
