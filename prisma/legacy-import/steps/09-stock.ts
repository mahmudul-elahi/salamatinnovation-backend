import { randomUUID } from 'node:crypto';
import { SerialStatus, StockReason, type Prisma } from '@prisma/client';
import {
  postStock,
  type StockEntry,
} from '../../../src/modules/inventory/ledger/ledger.js';
import {
  isValidSerial,
  normalizeSerial,
} from '../../../src/modules/inventory/ledger/serials.js';
import { date, type ImportContext, type ImportStep } from '../lib/context.js';

/** The source of the opening movements, so a second run can see them. */
export const OPENING_SOURCE = 'LEGACY_OPENING';

/** Laravel tenant_product_serials statuses that mean "on the shelf here". */
const ON_SHELF = new Set(['purchase', 'sale_return']);

interface LegacySerial {
  id: number;
  serial_number: string;
  product_variant_id: number;
  max_retail_price: string | null;
  generated_by: number | null;
  created_at: Date | null;
}

/**
 * Every Laravel serial becomes a serial unit, in the state Laravel's own
 * sale screen sees: on the shelf at a shop when that shop's latest
 * tenant_product_serials row is `purchase` or `sale_return`; otherwise its
 * latest row says sold or returned to the supplier; no row at all is a
 * label printed ahead of the goods. Units on the shelf come in as OPENING
 * stock through the app's own ledger, at their last purchase cost, so
 * levels, movements, events and averages are the app's. (Laravel's
 * `stocks` table is a stale cache and is not used; verify compares it.)
 * Sale and purchase history comes in a later step and does not move stock.
 */
export const stockStep: ImportStep = {
  name: 'stock',
  description: 'serial units and opening stock per shop',
  async run(ctx) {
    const onShelf = await units(ctx);
    await opening(ctx, onShelf);
  },
};

async function units({
  prisma,
  legacy,
  ids,
  report,
}: ImportContext): Promise<Map<string, Map<string, string[]>>> {
  // Each serial's latest row per shop, and its latest row overall.
  const perShop = new Map<
    number,
    Map<number, { id: number; status: string }>
  >();
  for (const r of await legacy.rows<{
    id: number;
    tenant_id: number;
    product_serial_id: number;
    status: string;
  }>(
    'SELECT id, tenant_id, product_serial_id, status FROM tenant_product_serials ORDER BY id',
  )) {
    const shops = perShop.get(r.product_serial_id) ?? new Map();
    shops.set(r.tenant_id, { id: r.id, status: r.status });
    perShop.set(r.product_serial_id, shops);
  }
  // The last price each serial was bought at.
  const cost = new Map<string, string>();
  for (const p of await legacy.rows<{
    serial_number: string;
    unit_price: string;
  }>(
    'SELECT serial_number, unit_price FROM purchase_items WHERE deleted_at IS NULL ORDER BY id',
  )) {
    if (Number(p.unit_price) > 0)
      cost.set(normalizeSerial(p.serial_number), String(p.unit_price));
  }

  const done = await ids.of('product_serials');
  const variants = await ids.of('product_variants');
  const branches = await ids.of('tenants');
  const users = await ids.of('users');
  // Units to bring in as opening stock: branch → variant → serials.
  const onShelf = new Map<string, Map<string, string[]>>();
  const rows: Prisma.SerialUnitCreateManyInput[] = [];
  const pairs: [number, string][] = [];
  const invalid: string[] = [];
  let noCost = 0;

  for (const s of await legacy.rows<LegacySerial>(
    'SELECT id, serial_number, product_variant_id, max_retail_price, generated_by, created_at FROM product_serials ORDER BY id',
  )) {
    if (done.has(String(s.id))) continue;
    const variantId = variants.get(String(s.product_variant_id));
    if (!variantId) {
      report.problem(
        'Serial of a variant not imported: skipped',
        s.serial_number,
      );
      continue;
    }
    const serial = normalizeSerial(s.serial_number).slice(0, 100);
    if (!isValidSerial(serial)) invalid.push(serial);

    const shops = [...(perShop.get(s.id) ?? new Map()).entries()];
    const shelf = shops
      .filter(([, r]) => ON_SHELF.has(r.status))
      .sort((a, b) => b[1].id - a[1].id);
    if (shelf.length > 1) {
      report.problem(
        'Serial on the shelf at two shops: put at the later one',
        serial,
      );
    }
    const last = shops.sort((a, b) => b[1].id - a[1].id)[0];
    const unitCost = cost.get(serial) ?? null;
    const id = randomUUID();
    let status: SerialStatus;
    let tenant: number | null = null;
    if (shelf.length) {
      // Received below as opening stock; until then a plain unit.
      status = SerialStatus.GENERATED;
      const branchId = branches.get(String(shelf[0]![0]))!;
      const byVariant = onShelf.get(branchId) ?? new Map<string, string[]>();
      byVariant.set(variantId, [...(byVariant.get(variantId) ?? []), serial]);
      onShelf.set(branchId, byVariant);
      if (!unitCost) noCost++;
    } else if (!last) {
      status = SerialStatus.GENERATED;
    } else {
      tenant = last[0];
      status =
        last[1].status === 'purchase_return'
          ? SerialStatus.RETURNED_TO_SUPPLIER
          : last[1].status === 'sale'
            ? SerialStatus.SOLD
            : SerialStatus.LOST;
      if (status === SerialStatus.LOST) {
        report.problem('Serial last seen in a transfer: saved as LOST', serial);
      }
    }
    rows.push({
      id,
      serial,
      variantId,
      branchId: tenant ? (branches.get(String(tenant)) ?? null) : null,
      status,
      unitCost,
      mrp: Number(s.max_retail_price) > 0 ? String(s.max_retail_price) : null,
      // A label printed ahead of the goods (Laravel generated_by), unless it
      // is on a shelf: the ledger takes those in as plain units.
      generatedById:
        !shelf.length && s.generated_by
          ? (users.get(String(s.generated_by)) ?? null)
          : null,
      createdAt: date(s.created_at) ?? undefined,
    });
    pairs.push([s.id, id]);
  }
  for (let i = 0; i < rows.length; i += 2000) {
    await prisma.serialUnit.createMany({ data: rows.slice(i, i + 2000) });
  }
  await ids.setMany('product_serials', pairs);
  for (const status of Object.values(SerialStatus)) {
    const n = rows.filter((r) => r.status === status).length;
    if (n && status !== SerialStatus.GENERATED)
      report.count(`serial units ${status}`, n);
  }
  report.count(
    'serial units GENERATED (labels, never received)',
    rows.filter((r) => r.status === SerialStatus.GENERATED).length -
      [...onShelf.values()].reduce(
        (n, m) => n + [...m.values()].flat().length,
        0,
      ),
  );
  if (invalid.length) {
    report.problem(
      'Serials the app would not accept today (kept as they are, so history finds them)',
      `${invalid.length}: ${invalid.slice(0, 5).join(' · ')}${invalid.length > 5 ? ' …' : ''}`,
    );
  }
  if (noCost) {
    report.problem(
      'Units on the shelf with no purchase price: valued at 0',
      `${noCost} unit(s)`,
    );
  }
  return onShelf;
}

async function opening(
  { prisma, report }: ImportContext,
  onShelf: Map<string, Map<string, string[]>>,
) {
  for (const [branchId, byVariant] of onShelf) {
    const already = await prisma.stockMovement.count({
      where: { branchId, sourceType: OPENING_SOURCE },
    });
    if (already) continue;
    const entries: StockEntry[] = [...byVariant].map(
      ([variantId, serials]) => ({
        kind: 'in',
        branchId,
        variantId,
        reason: StockReason.OPENING,
        quantity: serials.length,
        unitCost: null,
        serials,
      }),
    );
    await prisma.$transaction(
      (tx) =>
        postStock(
          tx,
          {
            type: OPENING_SOURCE,
            id: branchId,
            userId: null,
            details: {
              note: 'Stock on the shelf in the old system at cut-over',
            },
          },
          entries,
          { allowNegativeStock: false },
        ),
      { timeout: 600_000, maxWait: 60_000 },
    );
    const units = entries.reduce((n, e) => n + e.quantity, 0);
    report.count('opening stock units', units);
  }
  const value = await prisma.stockLevel.aggregate({
    _sum: { value: true, quantity: true },
  });
  report.count(
    'opening stock value (whole taka)',
    Math.round(Number(value._sum.value ?? 0)),
  );
}
