import { ApprovalStatus, Prisma } from '@prisma/client';
import {
  AccountingSupport,
  type BranchFilter,
} from '../../accounting/services/accounting-support.js';
import {
  count,
  date,
  money,
  type ReportDefinition,
  status,
  text,
} from '../report-definition.js';
import { PERIOD } from '../report-filters.js';
import {
  contains,
  inPeriod,
  isIn,
  PRODUCT_NAME,
  productMatches,
  where,
} from '../report-sql.js';

const APPROVAL = Object.values(ApprovalStatus);
const NEWEST: ReportDefinition['order'] = [
  ['date', 'desc'],
  ['sequence', 'desc'],
];

/** The purchase each serial unit last came in on. */
const LAST_PURCHASE = Prisma.sql`
  SELECT DISTINCT ON (i."serialUnitId")
    i."serialUnitId", i."variantId", i."purchaseId"
  FROM purchase_items i
  JOIN purchases d ON d.id = i."purchaseId" AND d."deletedAt" IS NULL
  WHERE i."serialUnitId" IS NOT NULL
  ORDER BY i."serialUnitId", d.date DESC, d."createdAt" DESC`;

/** Serial units by the purchase that brought them in: sold and still here. */
const stock: ReportDefinition = {
  key: 'stock',
  title: 'Stock by purchase',
  group: 'Inventory',
  permission: 'inventory:read',
  columns: [
    text('product', 'Product', { always: true, weight: 2.2 }),
    text('sku', 'SKU', { weight: 1.4 }),
    text('brand', 'Brand'),
    text('category', 'Category', { weight: 1.2 }),
    date('date', 'Purchased on', { weight: 1.2 }),
    text('supplier', 'Supplier', { weight: 1.4 }),
    text('number', 'Invoice', { weight: 1.2 }),
    text('branch', 'Branch', { weight: 1.2 }),
    text('serials', 'Serials', { weight: 2.2 }),
    count('quantity', 'Bought', { total: true, always: true }),
    count('sold', 'Sold', { total: true, always: true, weight: 0.7 }),
    count('inStock', 'In stock', { total: true, always: true, weight: 0.7 }),
    count('other', 'Returned, damaged or lost', { total: true }),
  ],
  filters: [
    ...PERIOD,
    'search',
    'branchId',
    'supplierId',
    'productId',
    'brandId',
    'categoryId',
  ],
  order: NEWEST,
  // A unit counts in the branch it is in now, or was sold from.
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT CONCAT(d.id, ':', v.id, ':', b.id) AS id, d.date,
      d."numberValue" AS sequence, d.number,
      ${PRODUCT_NAME} AS product, v.sku, r.name AS brand, g.name AS category,
      COALESCE(c.name, d."boughtFrom") AS supplier, b.name AS branch,
      STRING_AGG(s.serial, ', ' ORDER BY s.serial) AS serials,
      COUNT(*)::int AS quantity,
      COUNT(*) FILTER (WHERE s.status = 'SOLD')::int AS sold,
      COUNT(*) FILTER (WHERE s.status = 'IN_STOCK')::int AS "inStock",
      COUNT(*) FILTER (WHERE s.status NOT IN ('SOLD', 'IN_STOCK'))::int AS other
    FROM (${LAST_PURCHASE}) l
    JOIN serial_units s ON s.id = l."serialUnitId"
    JOIN purchases d ON d.id = l."purchaseId"
    JOIN branches b ON b.id = COALESCE(s."branchId", d."branchId")
    JOIN product_variants v ON v.id = l."variantId"
    JOIN products p ON p.id = v."productId"
    JOIN categories g ON g.id = p."categoryId"
    LEFT JOIN brands r ON r.id = p."brandId"
    LEFT JOIN contacts c ON c.id = d."supplierId"
    WHERE ${where(
      inBranch('b.id', branches),
      inPeriod('d.date', f),
      contains(f.search, 'p.name', 'v.sku', 'd.number', 's.serial'),
      isIn('d."supplierId"', f.supplierId),
      productMatches(f),
    )}
    GROUP BY d.id, v.id, p.id, r.id, g.id, c.id, b.id`,
};

/** What each branch holds now, with where it last came from. */
const stockLevels: ReportDefinition = {
  key: 'stock-levels',
  title: 'Stock in hand',
  group: 'Inventory',
  permission: 'inventory:read',
  statement: true,
  columns: [
    text('product', 'Product', { always: true, weight: 2.2 }),
    text('sku', 'SKU', { weight: 1.4 }),
    text('brand', 'Brand'),
    text('category', 'Category', { weight: 1.2 }),
    text('branch', 'Branch', { weight: 1.2 }),
    date('date', 'Last purchased', { weight: 1.2 }),
    text('supplier', 'Supplier', { weight: 1.4 }),
    text('number', 'Invoice', { weight: 1.2 }),
    text('serials', 'Serials', { weight: 2.6 }),
    count('lastQuantity', 'Last quantity'),
    count('inStock', 'In stock', { total: true, always: true }),
  ],
  filters: [
    'search',
    'branchId',
    'supplierId',
    'productId',
    'brandId',
    'categoryId',
  ],
  order: [
    ['product', 'asc'],
    ['branch', 'asc'],
  ],
  // Serial goods: the newest purchase of a unit still here, so goods that
  // were transferred in show theirs too. Others: the branch's newest.
  query: ({ filters: f, branches }) => {
    const from = isIn('d."supplierId"', f.supplierId);
    return Prisma.sql`
      SELECT CONCAT(x."branchId", ':', v.id) AS id,
        ${PRODUCT_NAME} AS product, v.sku, r.name AS brand,
        g.name AS category, b.name AS branch, l.date, l.number, l.supplier,
        (SELECT STRING_AGG(s.serial, ', ' ORDER BY s.serial)
          FROM serial_units s
          WHERE s."variantId" = v.id AND s."branchId" = x."branchId"
            AND s.status = 'IN_STOCK') AS serials,
        (SELECT SUM(i.quantity)::int FROM purchase_items i
          WHERE i."purchaseId" = l.id AND i."variantId" = v.id
        ) AS "lastQuantity",
        x.quantity AS "inStock"
      FROM stock_levels x
      JOIN branches b ON b.id = x."branchId"
      JOIN product_variants v ON v.id = x."variantId"
      JOIN products p ON p.id = v."productId"
      JOIN categories g ON g.id = p."categoryId"
      LEFT JOIN brands r ON r.id = p."brandId"
      LEFT JOIN LATERAL (
        SELECT d.id, d.date, d.number,
          COALESCE(c.name, d."boughtFrom") AS supplier
        FROM purchase_items i
        JOIN purchases d ON d.id = i."purchaseId" AND d."deletedAt" IS NULL
        LEFT JOIN contacts c ON c.id = d."supplierId"
        LEFT JOIN serial_units s ON s.id = i."serialUnitId"
        WHERE i."variantId" = v.id AND ${where(
          Prisma.sql`CASE WHEN s.id IS NULL THEN d."branchId" = x."branchId"
            ELSE s.status = 'IN_STOCK' AND s."branchId" = x."branchId" END`,
          from,
        )}
        ORDER BY d.date DESC, d."createdAt" DESC LIMIT 1
      ) l ON TRUE
      WHERE ${where(
        Prisma.sql`x.quantity <> 0`,
        AccountingSupport.sql(branches, 'x'),
        from && Prisma.sql`l.id IS NOT NULL`,
        contains(f.search, 'p.name', 'v.sku'),
        productMatches(f),
      )}`;
  },
};

/** Sent or received by one of the branches. */
const betweenBranches = (branches: BranchFilter) =>
  branches.all
    ? null
    : Prisma.sql`${inBranch('d."fromBranchId"', branches)!} OR ${inBranch('d."toBranchId"', branches)!}`;

function inBranch(column: string, branches: BranchFilter) {
  if (branches.all) return null;
  return branches.ids.length === 0
    ? Prisma.sql`FALSE`
    : isIn(column, branches.ids);
}

const transferFilters = [
  ...PERIOD,
  'search',
  'branchId',
  'fromBranchId',
  'toBranchId',
  'createdById',
  'status',
] as const;

const transfers = (
  report: Pick<ReportDefinition, 'key' | 'title' | 'group' | 'permission'>,
  table: 'stock_transfers' | 'cash_transfers',
): ReportDefinition => {
  const goods = table === 'stock_transfers';
  return {
    ...report,
    columns: [
      date('date', 'Date', { always: true }),
      text('number', 'Number', { always: true }),
      text('from', 'From', { always: true, weight: 1.5 }),
      text('to', 'To', { always: true, weight: 1.5 }),
      goods
        ? count('quantity', 'Items', { total: true, always: true, weight: 0.7 })
        : money('amount', 'Amount', { total: true, always: true, weight: 1.4 }),
      status('status', 'Status'),
      text('createdBy', 'Created by', { weight: 1.4 }),
      text('receivedBy', goods ? 'Received by' : 'Approved by', {
        weight: 1.4,
      }),
    ],
    filters: transferFilters,
    statuses: APPROVAL,
    order: NEWEST,
    query: ({ filters: f, branches }) => Prisma.sql`
      SELECT d.id, d.date, d."numberValue" AS sequence, d.number,
        o.name AS "from", t.name AS "to", d.status::text AS status,
        u.name AS "createdBy", a.name AS "receivedBy",
        ${
          goods
            ? Prisma.sql`(SELECT COALESCE(SUM(i.quantity), 0)::int
                FROM stock_transfer_items i
                WHERE i."transferId" = d.id) AS quantity`
            : Prisma.sql`d.amount`
        }
      FROM ${Prisma.raw(table)} d
      JOIN branches o ON o.id = d."fromBranchId"
      JOIN branches t ON t.id = d."toBranchId"
      LEFT JOIN users u ON u.id = d."createdById"
      LEFT JOIN users a ON a.id = ${
        goods
          ? Prisma.sql`COALESCE(d."receivedById", d."approvedById")`
          : Prisma.sql`d."approvedById"`
      }
      WHERE ${where(
        betweenBranches(branches),
        inPeriod('d.date', f),
        contains(f.search, 'd.number', 'd.note'),
        isIn('d."fromBranchId"', f.fromBranchId),
        isIn('d."toBranchId"', f.toBranchId),
        isIn('d."createdById"', f.createdById),
        isIn('d.status', f.status),
      )}`,
  };
};

const damages: ReportDefinition = {
  key: 'damages',
  title: 'Damaged products',
  group: 'Inventory',
  permission: 'stock_adjustments:read',
  columns: [
    date('date', 'Date', { always: true }),
    text('number', 'Number', { always: true }),
    text('branch', 'Branch', { weight: 1.5 }),
    count('quantity', 'Items', { total: true, always: true, weight: 0.7 }),
    status('status', 'Status'),
    text('createdBy', 'Created by', { weight: 1.4 }),
    text('approvedBy', 'Approved by', { weight: 1.4 }),
    text('note', 'Note', { weight: 2 }),
  ],
  filters: [...PERIOD, 'search', 'branchId', 'createdById', 'status'],
  statuses: APPROVAL,
  order: NEWEST,
  query: ({ filters: f, branches }) => Prisma.sql`
    SELECT d.id, d.date, d."numberValue" AS sequence, d.number,
      b.name AS branch, d.status::text AS status, u.name AS "createdBy",
      a.name AS "approvedBy", d.note,
      (SELECT COALESCE(SUM(ABS(i.quantity)), 0)::int
        FROM stock_adjustment_items i
        WHERE i."adjustmentId" = d.id) AS quantity
    FROM stock_adjustments d
    JOIN branches b ON b.id = d."branchId"
    LEFT JOIN users u ON u.id = d."createdById"
    LEFT JOIN users a ON a.id = d."approvedById"
    WHERE ${where(
      Prisma.sql`d.type = 'DAMAGE'`,
      AccountingSupport.sql(branches, 'd'),
      inPeriod('d.date', f),
      contains(f.search, 'd.number', 'd.note'),
      isIn('d."createdById"', f.createdById),
      isIn('d.status', f.status),
    )}`,
};

export const INVENTORY_REPORTS: ReportDefinition[] = [
  stock,
  stockLevels,
  transfers(
    {
      key: 'stock-transfers',
      title: 'Stock transfers',
      group: 'Inventory',
      permission: 'stock_transfers:read',
    },
    'stock_transfers',
  ),
  damages,
  transfers(
    {
      key: 'cash-transfers',
      title: 'Cash transfers',
      group: 'Money',
      permission: 'cash_transfers:read',
    },
    'cash_transfers',
  ),
];
