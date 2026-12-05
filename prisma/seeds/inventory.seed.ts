import {
  AdjustmentType,
  ApprovalStatus,
  DocumentType,
  type Prisma,
  PrismaClient,
  StockReason,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { formatDocumentNumber } from '../../src/modules/document-sequences/document-types.js';
import { generateSerials } from '../../src/modules/inventory/ledger/generate.js';
import {
  type LedgerSource,
  postStock,
  type StockEntry,
} from '../../src/modules/inventory/ledger/ledger.js';
import { ADJUSTMENT_SOURCE } from '../../src/modules/inventory/services/adjustments.service.js';
import { TRANSFER_SOURCE } from '../../src/modules/inventory/services/transfers.service.js';

type Tx = Prisma.TransactionClient;

/** Opening stock per branch: units of each serial variant, of the others. */
const OPENING: Record<string, { serialUnits: number; quantity: number }> = {
  'WH-01': { serialUnits: 3, quantity: 50 },
  'GUL-01': { serialUnits: 2, quantity: 20 },
};

interface OpeningItem {
  variantId: string;
  serial: string | null;
  quantity: number;
  unitCost: string;
}

interface SeedVariant {
  id: string;
  sku: string;
  tracking: TrackingMode;
  cost: Decimal;
}

/** The next number of a series, as DocumentSequenceService gives it. */
async function nextNumber(tx: Tx, docType: DocumentType) {
  const [{ lastValue }] = await tx.$queryRaw<{ lastValue: number }[]>`
    INSERT INTO document_sequences ("docType", "lastValue", "updatedAt")
    VALUES (${docType}::"DocumentType", 1, now())
    ON CONFLICT ("docType")
    DO UPDATE SET "lastValue" = document_sequences."lastValue" + 1, "updatedAt" = now()
    RETURNING "lastValue"`;
  return {
    value: lastValue,
    number: formatDocumentNumber(docType, lastValue, new Date(), 'UTC'),
  };
}

/** A made-up 15-digit IMEI-like serial, unique per branch, variant and unit. */
function demoSerial(
  branchIndex: number,
  variantIndex: number,
  unit: number,
): string {
  return `35${branchIndex}${String(variantIndex).padStart(4, '0')}${String(unit).padStart(8, '0')}`;
}

const today = () =>
  new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Demo stock for local development: opening stock at the warehouse and
 * Gulshan (serial phones with made-up IMEIs, chargers by quantity), one
 * approved transfer to Dhanmondi, one draft transfer, and three serial
 * labels printed ahead of a delivery. Runs once: skipped when any stock
 * movement exists.
 */
export async function seedInventory(prisma: PrismaClient): Promise<void> {
  if ((await prisma.stockMovement.count()) > 0) {
    console.log('[SEED] Stock already recorded; skipping demo inventory.');
    return;
  }
  console.log('[SEED] Seeding demo inventory...');

  const admin = await prisma.user.findFirst({
    where: { isSuperAdmin: true },
    select: { id: true },
  });
  const branches = await prisma.branch.findMany({
    where: { code: { in: ['WH-01', 'GUL-01', 'DHN-01'] } },
    select: { id: true, code: true },
  });
  const branch = new Map(branches.map((b) => [b.code, b.id]));
  const rows = await prisma.productVariant.findMany({
    where: {
      product: {
        slug: {
          in: [
            'samsung-galaxy-s24',
            'iphone-15',
            'xiaomi-redmi-note-13',
            'anker-20w-usb-c-charger',
          ],
        },
      },
    },
    select: {
      id: true,
      sku: true,
      product: { select: { tracking: true } },
      price: { select: { maxRetailPrice: true, dealerPrice: true } },
    },
    orderBy: { sku: 'asc' },
  });
  if (!admin || branch.size < 3 || rows.length === 0) {
    console.log(
      '[SEED] Demo branches or products missing; skipping inventory.',
    );
    return;
  }
  const variants: SeedVariant[] = rows.map((row) => {
    const dealer = row.price?.dealerPrice ?? null;
    const mrp = new Decimal(row.price?.maxRetailPrice.toString() ?? '0');
    return {
      id: row.id,
      sku: row.sku,
      tracking: row.product.tracking,
      cost: (dealer ? new Decimal(dealer.toString()) : mrp.times(0.8))
        .times(0.95)
        .toDecimalPlaces(2),
    };
  });
  const serialIds = new Map<string, string[]>();

  // Opening stock.
  for (const [code, counts] of Object.entries(OPENING)) {
    const branchId = branch.get(code)!;
    const branchIndex = [...Object.keys(OPENING)].indexOf(code) + 1;
    await prisma.$transaction(async (tx) => {
      const { value, number } = await nextNumber(
        tx,
        DocumentType.STOCK_ADJUSTMENT,
      );
      const items = variants.flatMap((variant, variantIndex): OpeningItem[] =>
        variant.tracking === TrackingMode.SERIAL
          ? Array.from({ length: counts.serialUnits }, (_, unit) => ({
              variantId: variant.id,
              serial: demoSerial(branchIndex, variantIndex, unit + 1),
              quantity: 1,
              unitCost: variant.cost.toFixed(2),
            }))
          : [
              {
                variantId: variant.id,
                serial: null,
                quantity: counts.quantity,
                unitCost: variant.cost.toFixed(2),
              },
            ],
      );
      const adjustment = await tx.stockAdjustment.create({
        data: {
          number,
          numberValue: value,
          branchId,
          type: AdjustmentType.OPENING,
          date: today(),
          status: ApprovalStatus.APPROVED,
          note: 'Opening stock (demo)',
          createdById: admin.id,
          approvedById: admin.id,
          approvedAt: new Date(),
          items: {
            create: items.map((item, index) => ({
              ...item,
              sortOrder: index + 1,
            })),
          },
        },
        include: { items: true },
      });
      const source: LedgerSource = {
        type: ADJUSTMENT_SOURCE,
        id: adjustment.id,
        userId: admin.id,
        details: { number },
      };
      const entries: StockEntry[] = adjustment.items.map((item) => ({
        kind: 'in',
        branchId,
        variantId: item.variantId,
        reason: StockReason.OPENING,
        quantity: item.quantity,
        unitCost: new Decimal(item.unitCost!.toString()),
        serials: item.serial ? [item.serial] : undefined,
        sourceLineId: item.id,
      }));
      await postStock(tx, source, entries, { allowNegativeStock: false });
      const units = await tx.serialUnit.findMany({
        where: {
          serial: { in: items.flatMap((i) => (i.serial ? [i.serial] : [])) },
        },
        select: { id: true, serial: true, variantId: true },
        orderBy: { serial: 'asc' },
      });
      for (const unit of units) {
        await tx.stockAdjustmentItem.updateMany({
          where: { adjustmentId: adjustment.id, serial: unit.serial },
          data: { serialUnitId: unit.id },
        });
        const key = `${code}|${unit.variantId}`;
        serialIds.set(key, [...(serialIds.get(key) ?? []), unit.id]);
      }
    });
  }

  // Transfers from the warehouse: one approved to Dhanmondi, one draft to
  // Gulshan, each with the first unit left of each serial variant and a
  // few chargers.
  const warehouse = branch.get('WH-01')!;
  for (const [to, status, chargers] of [
    ['DHN-01', ApprovalStatus.APPROVED, 5],
    ['GUL-01', ApprovalStatus.DRAFT, 2],
  ] as const) {
    const toBranchId = branch.get(to)!;
    await prisma.$transaction(async (tx) => {
      const { value, number } = await nextNumber(
        tx,
        DocumentType.STOCK_TRANSFER,
      );
      const items = variants.map((variant) => {
        if (variant.tracking !== TrackingMode.SERIAL) {
          return {
            variantId: variant.id,
            serialUnitId: null,
            quantity: chargers,
          };
        }
        const units = serialIds.get(`WH-01|${variant.id}`)!;
        return {
          variantId: variant.id,
          serialUnitId: units.shift()!,
          quantity: 1,
        };
      });
      const approved = status === ApprovalStatus.APPROVED;
      const transfer = await tx.stockTransfer.create({
        data: {
          number,
          numberValue: value,
          fromBranchId: warehouse,
          toBranchId,
          date: today(),
          status,
          note: approved ? 'Weekly restock (demo)' : 'Restock request (demo)',
          createdById: admin.id,
          ...(approved && {
            approvedById: admin.id,
            approvedAt: new Date(),
            handedOverById: admin.id,
            receivedById: admin.id,
          }),
          items: {
            create: items.map((item, index) => ({
              ...item,
              sortOrder: index + 1,
            })),
          },
        },
        include: { items: true },
      });
      if (!approved) return;
      await postStock(
        tx,
        {
          type: TRANSFER_SOURCE,
          id: transfer.id,
          userId: admin.id,
          details: { number },
        },
        transfer.items.map((item) => ({
          kind: 'move',
          fromBranchId: warehouse,
          toBranchId,
          variantId: item.variantId,
          quantity: item.quantity,
          serialUnitIds: item.serialUnitId ? [item.serialUnitId] : undefined,
          sourceLineId: item.id,
        })),
        { allowNegativeStock: false },
      );
    });
  }

  // Labels printed ahead of a delivery.
  const phone = variants.find((v) => v.tracking === TrackingMode.SERIAL);
  if (phone) {
    await prisma.$transaction((tx) =>
      generateSerials(tx, {
        variantId: phone.id,
        branchId: warehouse,
        count: 3,
        mrp: null,
        userId: admin.id,
      }),
    );
  }
}
