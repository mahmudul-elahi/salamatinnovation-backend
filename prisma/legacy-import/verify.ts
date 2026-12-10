// Step 30: proves the import against Laravel. Usage:
//   LEGACY_DATABASE_URL=mysql://reader:…@host:3306/db npm run legacy:verify
// Run it right after the import, before anything is sold: money checks
// read the opening entries, so later postings don't disturb them. Exits 1
// when a check fails.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, SerialStatus } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { checkStock } from '../../src/modules/inventory/ledger/verify.js';
import { IdMap } from './lib/id-map.js';
import { LegacyDb } from './lib/legacy-db.js';
import { CONTACT_BALANCE_SQL, OPENING_ENTRY } from './steps/10-opening.js';

interface Check {
  name: string;
  laravel: string;
  here: string;
  ok: boolean;
  /** Informational only: shown, never fails the run. */
  info?: boolean;
  details?: string[];
}

const checks: Check[] = [];
const add = (c: Check) => checks.push(c);
const n = (v: unknown) => Number(v ?? 0);
const money = (v: Decimal) => v.toFixed(2);

/** Counts that should match one to one. */
function same(name: string, laravel: number, here: number, details?: string[]) {
  add({
    name,
    laravel: String(laravel),
    here: String(here),
    ok: laravel === here,
    details,
  });
}

async function main(): Promise<void> {
  const legacyUrl = process.env.LEGACY_DATABASE_URL;
  const databaseUrl = process.env.DATABASE_URL;
  if (!legacyUrl || !databaseUrl)
    throw new Error('Set LEGACY_DATABASE_URL and DATABASE_URL.');
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: databaseUrl }),
  });
  const legacy = await LegacyDb.connect(legacyUrl);
  const ids = new IdMap(prisma);
  const one = async (sql: string) =>
    n(Object.values((await legacy.rows(sql))[0] ?? {})[0]);
  try {
    // People and places.
    same(
      'Shops',
      await one('SELECT COUNT(*) FROM tenants'),
      await prisma.branch.count(),
    );
    same(
      'Employees',
      await one('SELECT COUNT(*) FROM employee_profiles'),
      await prisma.employee.count(),
    );
    const liveContacts = await legacy.rows<{ id: number }>(
      'SELECT id FROM contacts WHERE deleted_at IS NULL',
    );
    const contactMap = await ids.of('contacts');
    same(
      'Contacts (live in Laravel) brought in, same phones merged',
      liveContacts.length,
      liveContacts.filter((c) => contactMap.has(String(c.id))).length,
    );

    same(
      'Attendance days',
      await one('SELECT COUNT(*) FROM attendances'),
      await prisma.attendanceDay.count(),
    );
    same(
      'Attendance punches',
      await one(
        'SELECT COUNT(*) FROM attendance_details WHERE in_time IS NOT NULL',
      ),
      await prisma.attendanceSession.count(),
    );
    same(
      'Leave requests',
      await one('SELECT COUNT(*) FROM leave_requests'),
      await prisma.leaveRequest.count(),
    );

    same(
      'Chat conversations',
      await one('SELECT COUNT(*) FROM chat_conversations'),
      await prisma.chatConversation.count(),
    );
    same(
      'Chat messages',
      await one('SELECT COUNT(*) FROM chat_messages'),
      await prisma.chatMessage.count(),
    );

    // Catalog.
    same(
      'Products (live)',
      await one('SELECT COUNT(*) FROM products WHERE deleted_at IS NULL'),
      await prisma.product.count({ where: { deletedAt: null } }),
    );
    same(
      'Active variants (one per combination of values)',
      await one(`SELECT COUNT(*) FROM (SELECT DISTINCT product_id, sig FROM (
        SELECT v.product_id, GROUP_CONCAT(x.attribute_value_id ORDER BY x.attribute_value_id) sig
        FROM product_variants v JOIN products p ON p.id = v.product_id
        JOIN variant_attribute_values x ON x.product_variant_id = v.id
        WHERE v.deleted_at IS NULL AND p.deleted_at IS NULL AND v.status = '1'
        GROUP BY v.id) t) u`),
      await prisma.productVariant.count({ where: { isActive: true } }),
    );

    // Serials: Laravel's own rule, each serial counted once.
    const state = await legacy.rows<{ st: string | null; c: number }>(`
      SELECT CASE WHEN EXISTS (
          SELECT 1 FROM tenant_product_serials a
          JOIN (SELECT tenant_id, product_serial_id, MAX(id) id FROM tenant_product_serials GROUP BY 1, 2) l ON l.id = a.id
          WHERE a.product_serial_id = ps.id AND a.status IN ('purchase', 'sale_return'))
        THEN 'in_stock'
        ELSE (SELECT status FROM tenant_product_serials t WHERE t.product_serial_id = ps.id ORDER BY id DESC LIMIT 1)
        END st, COUNT(*) c
      FROM product_serials ps GROUP BY st`);
    const laravelState = (k: string | null) =>
      n(state.find((s) => s.st === k)?.c);
    const units = async (status: SerialStatus) =>
      prisma.serialUnit.count({ where: { status } });
    same(
      'Serial units in stock',
      laravelState('in_stock'),
      await units(SerialStatus.IN_STOCK),
    );
    same(
      'Serial units sold',
      laravelState('sale'),
      await units(SerialStatus.SOLD),
    );
    same(
      'Serial units returned to the supplier',
      laravelState('purchase_return'),
      await units(SerialStatus.RETURNED_TO_SUPPLIER),
    );
    same(
      'Serial labels never received',
      laravelState(null),
      await units(SerialStatus.GENERATED),
    );

    // Stock per shop.
    const branches = await ids.of('tenants');
    const codes = new Map(
      (await prisma.branch.findMany({ select: { id: true, code: true } })).map(
        (b) => [b.id, b.code],
      ),
    );
    const laravelShelf = await legacy.rows<{ tenant_id: number; c: number }>(`
      SELECT tenant_id, COUNT(*) c FROM (
        SELECT a.product_serial_id, MAX(a.id) id FROM tenant_product_serials a
        JOIN (SELECT tenant_id, product_serial_id, MAX(id) id FROM tenant_product_serials GROUP BY 1, 2) l ON l.id = a.id
        WHERE a.status IN ('purchase', 'sale_return') GROUP BY a.product_serial_id) s
      JOIN tenant_product_serials t ON t.id = s.id GROUP BY tenant_id`);
    const levels = await prisma.stockLevel.groupBy({
      by: ['branchId'],
      _sum: { quantity: true },
    });
    const stocksTable = await legacy.rows<{ tenant_id: number; q: number }>(
      'SELECT tenant_id, SUM(quantity) q FROM stocks GROUP BY tenant_id',
    );
    const shelfDiff: string[] = [];
    const cacheDiff: string[] = [];
    for (const [tenant, branchId] of branches) {
      const want = n(
        laravelShelf.find((r) => String(r.tenant_id) === tenant)?.c,
      );
      const have = n(
        levels.find((l) => l.branchId === branchId)?._sum.quantity,
      );
      const cache = n(
        stocksTable.find((r) => String(r.tenant_id) === tenant)?.q,
      );
      if (want !== have)
        shelfDiff.push(`${codes.get(branchId)}: Laravel ${want}, here ${have}`);
      if (cache !== have)
        cacheDiff.push(
          `${codes.get(branchId)}: stocks table ${cache}, serials ${have}`,
        );
    }
    add({
      name: 'Stock per shop (Laravel serial rule)',
      laravel: String(laravelShelf.reduce((s, r) => s + n(r.c), 0)),
      here: String(levels.reduce((s, l) => s + n(l._sum.quantity), 0)),
      ok: shelfDiff.length === 0,
      details: shelfDiff,
    });
    add({
      name: "Laravel's stocks table (a cache; for the record)",
      laravel: String(stocksTable.reduce((s, r) => s + n(r.q), 0)),
      here: String(levels.reduce((s, l) => s + n(l._sum.quantity), 0)),
      ok: true,
      info: true,
      details: cacheDiff,
    });
    const stock = await checkStock(prisma);
    add({
      name: 'Stock levels = their movements; serial counts = units in stock',
      laravel: '0 differences',
      here: `${stock.levels.length + stock.serials.length} differences`,
      ok: stock.levels.length + stock.serials.length === 0,
    });

    // Money at the cut-over.
    const contacts = await ids.of('contacts');
    const want = new Map<string, Decimal>();
    for (const r of await legacy.rows<{
      tenant_id: number;
      contact_id: number | null;
      bal: string;
    }>(CONTACT_BALANCE_SQL)) {
      const branchId = branches.get(String(r.tenant_id));
      const contactId = contacts.get(String(r.contact_id));
      if (!branchId || !contactId) continue;
      const k = `${branchId}|${contactId}`;
      want.set(k, (want.get(k) ?? new Decimal(0)).plus(r.bal));
    }
    const have = new Map<string, Decimal>();
    for (const r of await prisma.$queryRaw<
      { branchId: string; contactId: string; bal: string }[]
    >`
      SELECT l."branchId", l."contactId", SUM(l.debit - l.credit)::text bal
      FROM journal_lines l JOIN journal_entries e ON e.id = l."entryId"
      WHERE e."sourceType" = ${OPENING_ENTRY} AND l."contactId" IS NOT NULL
      GROUP BY 1, 2`) {
      have.set(`${r.branchId}|${r.contactId}`, new Decimal(r.bal));
    }
    const balDiff: string[] = [];
    let wantTotal = new Decimal(0);
    let haveTotal = new Decimal(0);
    for (const k of new Set([...want.keys(), ...have.keys()])) {
      const w = want.get(k) ?? new Decimal(0);
      const h = have.get(k) ?? new Decimal(0);
      wantTotal = wantTotal.plus(w.abs());
      haveTotal = haveTotal.plus(h.abs());
      if (!w.eq(h)) balDiff.push(`${k}: Laravel ${money(w)}, here ${money(h)}`);
    }
    add({
      name: 'Contact balances per shop (sum of |balance|)',
      laravel: money(wantTotal),
      here: money(haveTotal),
      ok: balDiff.length === 0,
      details: balDiff.slice(0, 20),
    });

    const users = await ids.of('users');
    const dirWant = new Map<string, Decimal>();
    for (const r of await legacy.rows<{
      tenant_id: number;
      user_id: number;
      total: string;
    }>(`
      SELECT tenant_id, user_id, SUM(total) total FROM (
        SELECT tenant_id, user_id, amount total FROM investments WHERE deleted_at IS NULL
        UNION ALL SELECT tenant_id, user_id, -amount FROM incomes) x GROUP BY 1, 2`)) {
      const k = `${branches.get(String(r.tenant_id))}|${users.get(String(r.user_id))}`;
      dirWant.set(k, (dirWant.get(k) ?? new Decimal(0)).plus(r.total));
    }
    const dirDiff: string[] = [];
    for (const r of await prisma.$queryRaw<
      { branchId: string; directorId: string; bal: string }[]
    >`
      SELECT l."branchId", a."directorId", SUM(l.credit - l.debit)::text bal
      FROM journal_lines l JOIN accounts a ON a.id = l."accountId"
      WHERE a."directorId" IS NOT NULL
      GROUP BY 1, 2`) {
      const k = `${r.branchId}|${r.directorId}`;
      const w = dirWant.get(k) ?? new Decimal(0);
      if (!w.eq(r.bal))
        dirDiff.push(`${k}: Laravel ${money(w)}, here ${r.bal}`);
      dirWant.delete(k);
    }
    for (const [k, w] of dirWant)
      if (!w.isZero()) dirDiff.push(`${k}: Laravel ${money(w)}, here 0`);
    add({
      name: 'Director balances per shop',
      laravel: 'deposits − withdrawals',
      here: dirDiff.length ? `${dirDiff.length} differ` : 'equal',
      ok: dirDiff.length === 0,
      details: dirDiff,
    });

    const stockValue = await prisma.stockLevel.aggregate({
      _sum: { value: true },
    });
    const [inventory] = await prisma.$queryRaw<{ v: string | null }[]>`
      SELECT SUM(l.debit - l.credit)::text v FROM journal_lines l
      JOIN accounts a ON a.id = l."accountId" WHERE a."systemKey" = 'INVENTORY'`;
    add({
      name: 'Inventory account = stock value',
      laravel: money(new Decimal(String(stockValue._sum.value ?? 0))),
      here: money(new Decimal(inventory?.v ?? 0)),
      ok: new Decimal(String(stockValue._sum.value ?? 0)).eq(inventory?.v ?? 0),
    });
    const [tb] = await prisma.$queryRaw<
      { d: string | null; c: string | null }[]
    >`
      SELECT SUM(debit)::text d, SUM(credit)::text c FROM journal_lines`;
    add({
      name: 'Trial balance: debits = credits',
      laravel: money(new Decimal(tb?.d ?? 0)),
      here: money(new Decimal(tb?.c ?? 0)),
      ok: new Decimal(tb?.d ?? 0).eq(tb?.c ?? 0),
    });

    for (const extra of await historyChecks(legacy, prisma)) add(extra);
    for (const extra of await storeChecks(legacy, prisma)) add(extra);
  } finally {
    await legacy.close();
    await prisma.$disconnect();
  }

  let failed = 0;
  for (const c of checks) {
    const mark = c.info ? 'info' : c.ok ? ' ok ' : 'FAIL';
    if (!c.ok && !c.info) failed++;
    console.log(`[${mark}] ${c.name}: Laravel ${c.laravel} · here ${c.here}`);
    for (const d of c.details ?? []) console.log(`         ${d}`);
  }
  console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
  process.exit(failed ? 1 : 0);
}

/** Documents brought in by the history step; none until it has run. */
async function historyChecks(
  legacy: LegacyDb,
  prisma: PrismaClient,
): Promise<Check[]> {
  const out: Check[] = [];
  const pairs: [string, string, () => Promise<{ c: number; t: Decimal }>][] = [
    [
      'Sales',
      'sales',
      async () => {
        const a = await prisma.sale.aggregate({
          _count: true,
          _sum: { grandTotal: true },
          where: { deletedAt: null },
        });
        return { c: a._count, t: new Decimal(String(a._sum.grandTotal ?? 0)) };
      },
    ],
    [
      'Sale returns',
      'sale_returns',
      async () => {
        const a = await prisma.saleReturn.aggregate({
          _count: true,
          _sum: { grandTotal: true },
          where: { deletedAt: null },
        });
        return { c: a._count, t: new Decimal(String(a._sum.grandTotal ?? 0)) };
      },
    ],
    [
      'Purchases',
      'purchases',
      async () => {
        const a = await prisma.purchase.aggregate({
          _count: true,
          _sum: { grandTotal: true },
          where: { deletedAt: null },
        });
        return { c: a._count, t: new Decimal(String(a._sum.grandTotal ?? 0)) };
      },
    ],
    [
      'Purchase returns',
      'purchase_returns',
      async () => {
        const a = await prisma.purchaseReturn.aggregate({
          _count: true,
          _sum: { grandTotal: true },
          where: { deletedAt: null },
        });
        return { c: a._count, t: new Decimal(String(a._sum.grandTotal ?? 0)) };
      },
    ],
    [
      'Online orders',
      'orders',
      async () => {
        const a = await prisma.order.aggregate({
          _count: true,
          _sum: { grandTotal: true },
          where: { deletedAt: null, source: 'STOREFRONT' },
        });
        return { c: a._count, t: new Decimal(String(a._sum.grandTotal ?? 0)) };
      },
    ],
  ];
  for (const [name, table, kind, where] of [
    ['Expenses', 'expenses', 'EXPENSE', ''],
    [
      'Director deposits',
      'investments',
      'DIRECTOR_DEPOSIT',
      'WHERE deleted_at IS NULL',
    ],
    ['Director withdrawals', 'incomes', 'DIRECTOR_WITHDRAWAL', ''],
  ] as const) {
    const [l] = await legacy.rows<{ c: number; t: string | null }>(
      `SELECT COUNT(*) c, SUM(amount) t FROM ${table} ${where}`,
    );
    const h = await prisma.moneyEntry.aggregate({
      _count: true,
      _sum: { amount: true },
      where: { kind, deletedAt: null },
    });
    if (h._count === 0) continue;
    const t = new Decimal(l?.t ?? 0);
    const ht = new Decimal(String(h._sum.amount ?? 0));
    out.push({
      name: `${name} (count · total)`,
      laravel: `${n(l?.c)} · ${money(t)}`,
      here: `${h._count} · ${money(ht)}`,
      ok: n(l?.c) === h._count && t.eq(ht),
    });
  }
  for (const [name, table, here] of pairs) {
    const [l] = await legacy.rows<{ c: number; t: string | null }>(
      `SELECT COUNT(*) c, SUM(grand_total) t FROM ${table} WHERE deleted_at IS NULL`,
    );
    const h = await here();
    if (h.c === 0) continue;
    const t = new Decimal(l?.t ?? 0);
    out.push({
      name: `${name} (count · total)`,
      laravel: `${n(l?.c)} · ${money(t)}`,
      here: `${h.c} · ${money(h.t)}`,
      ok: n(l?.c) === h.c && t.eq(h.t),
    });
  }
  return out;
}

/** The online store; none until the store step has run. */
async function storeChecks(
  legacy: LegacyDb,
  prisma: PrismaClient,
): Promise<Check[]> {
  if ((await prisma.order.count()) === 0) return [];
  const one = async (sql: string) =>
    n(Object.values((await legacy.rows(sql))[0] ?? {})[0]);
  const out: Check[] = [];
  const count = async (name: string, sql: string, here: Promise<number>) => {
    const l = await one(sql);
    const h = await here;
    out.push({ name, laravel: String(l), here: String(h), ok: l === h });
  };
  await count(
    'Order lines (live orders)',
    `SELECT COUNT(*) FROM order_lists l JOIN orders o ON o.id = l.order_id
     WHERE l.deleted_at IS NULL AND o.deleted_at IS NULL
       AND (l.pre_owned_id IS NOT NULL OR EXISTS (SELECT 1 FROM products p WHERE p.id = l.product_id))`,
    prisma.orderItem.count({
      where: { order: { deletedAt: null, source: 'STOREFRONT' } },
    }),
  );
  await count(
    'Successful online payments',
    'SELECT COUNT(*) FROM order_payment_histories WHERE status = 1',
    prisma.orderPayment.count({
      where: { status: 'SUCCESSFUL', order: { source: 'STOREFRONT' } },
    }),
  );
  await count(
    'Pre-owned devices',
    'SELECT COUNT(*) FROM pre_owneds WHERE deleted_at IS NULL',
    prisma.preOwned.count(),
  );
  await count(
    'Coupons',
    'SELECT COUNT(*) FROM new_coupons WHERE deleted_at IS NULL',
    prisma.coupon.count(),
  );
  await count('Offers', 'SELECT COUNT(*) FROM offers', prisma.offer.count());
  await count(
    'Elite tiers',
    'SELECT COUNT(*) FROM elites WHERE deleted_at IS NULL',
    prisma.eliteTier.count(),
  );
  await count(
    'EMI tenures',
    'SELECT COUNT(*) FROM emi_tenures',
    prisma.emiTenure.count(),
  );
  await count(
    'Reviews',
    'SELECT COUNT(*) FROM reviews WHERE deleted_at IS NULL',
    prisma.review.count(),
  );
  await count(
    'Sell requests',
    'SELECT COUNT(*) FROM sell_device_requests WHERE deleted_at IS NULL',
    prisma.sellRequest.count(),
  );
  await count(
    'Loyalty points (all customers)',
    'SELECT COALESCE(SUM(total_points), 0) FROM contacts WHERE deleted_at IS NULL',
    prisma.contact
      .aggregate({ _sum: { loyaltyPoints: true } })
      .then((a) => a._sum.loyaltyPoints ?? 0),
  );
  if ((await prisma.shipment.count()) > 0) {
    for (const [name, sql, here] of [
      [
        'Pages',
        'SELECT COUNT(*) FROM pages WHERE deleted_at IS NULL',
        prisma.page.count(),
      ],
      [
        'Sliders',
        'SELECT COUNT(*) FROM sliders WHERE deleted_at IS NULL',
        prisma.slider.count(),
      ],
      [
        'FAQs (both languages in one)',
        'SELECT COUNT(DISTINCT COALESCE(group_id, -id)) FROM faqs',
        prisma.faq.count(),
      ],
      [
        'News posts',
        'SELECT COUNT(*) FROM news WHERE deleted_at IS NULL',
        prisma.newsPost.count(),
      ],
      [
        'Blog posts',
        'SELECT COUNT(*) FROM blog_posts WHERE deleted_at IS NULL',
        prisma.blogPost.count(),
      ],
      [
        'Careers (and closed ones with applications)',
        'SELECT COUNT(*) FROM careers c WHERE c.deleted_at IS NULL OR EXISTS (SELECT 1 FROM career_applies a WHERE a.career_id = c.id AND a.deleted_at IS NULL)',
        prisma.career.count(),
      ],
      ['Telesales', 'SELECT COUNT(*) FROM telesales', prisma.telesale.count()],
      [
        'Order confirmations',
        'SELECT COUNT(*) FROM order_confirmations',
        prisma.orderConfirmation.count(),
      ],
      [
        'Courier parcels',
        "SELECT COUNT(*) FROM courier_orders WHERE consignment_id IS NOT NULL AND consignment_id <> ''",
        prisma.shipment.count(),
      ],
    ] as const) {
      await count(name, sql, here);
    }
  }
  if ((await prisma.file.count({ where: { purpose: 'MEDIA' } })) > 0) {
    const media = await one(
      `SELECT COUNT(*) FROM media WHERE collection_name = 'global_media'`,
    );
    const here = await prisma.file.count({ where: { purpose: 'MEDIA' } });
    out.push({
      name: 'Media library files (only those the source still has)',
      laravel: String(media),
      here: String(here),
      ok: true,
      info: true,
    });
    const broken = await prisma.file.count({
      where: { status: { notIn: ['READY', 'SCANNING'] } },
    });
    out.push({
      name: 'Imported files ready to serve',
      laravel: '0 not ready',
      here: `${broken} not ready`,
      ok: broken === 0,
    });
  }
  const [entries] = await prisma.$queryRaw<{ bad: bigint }[]>`
    SELECT COUNT(*) bad FROM contacts c
    WHERE c."loyaltyPoints" <> COALESCE((SELECT SUM(points) FROM loyalty_entries e WHERE e."contactId" = c.id), 0)`;
  out.push({
    name: "Loyalty entries add up to each customer's points",
    laravel: '0 differ',
    here: `${Number(entries?.bad ?? 0)} differ`,
    ok: Number(entries?.bad ?? 0) === 0,
  });
  return out;
}

main().catch((err: unknown) => {
  console.error('[VERIFY] Failed:', err);
  process.exit(1);
});
