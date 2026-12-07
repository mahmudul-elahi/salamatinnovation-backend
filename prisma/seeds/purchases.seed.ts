import { randomUUID } from 'node:crypto';
import {
  ContactOrigin,
  ContactType,
  DocPaymentStatus,
  DocumentType,
  type PrismaClient,
  StockReason,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { JournalSource } from '../../src/modules/accounting/ledger/journal-sources.js';
import { PostingService } from '../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import { postStock } from '../../src/modules/inventory/ledger/ledger.js';
import {
  computeTotals,
  landedCosts,
  purchaseLines,
  purchaseReturnLines,
} from '../../src/modules/purchases/purchase-math.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const SUPPLIER = {
  name: 'Demo Distribution Ltd',
  phone: '+8801700000017',
};

const today = () =>
  new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Demo purchases for local development: a supplier, a due purchase of three
 * phones and ten chargers into Gulshan with shipping, and a return of one
 * of the phones. Runs once: skipped when any purchase exists.
 */
export async function seedPurchases(prisma: PrismaClient): Promise<void> {
  if ((await prisma.purchase.count()) > 0) {
    console.log('[SEED] Purchases already recorded; skipping demo purchases.');
    return;
  }
  console.log('[SEED] Seeding demo purchases...');
  const [admin, branch, phone, charger] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.branch.findFirst({ where: { code: 'GUL-01' } }),
    prisma.productVariant.findFirst({
      where: {
        product: {
          slug: 'xiaomi-redmi-note-13',
          tracking: TrackingMode.SERIAL,
        },
      },
      orderBy: { sku: 'asc' },
    }),
    prisma.productVariant.findFirst({
      where: {
        product: {
          slug: 'anker-20w-usb-c-charger',
          tracking: TrackingMode.NONE,
        },
      },
      orderBy: { sku: 'asc' },
    }),
  ]);
  if (!admin || !branch || !phone || !charger) {
    console.log('[SEED] Demo branch or products missing; skipping purchases.');
    return;
  }
  // Numbers read only the company's time zone, and these carry no date.
  const sequences = new DocumentSequenceService({
    get: () => Promise.resolve({ timeZone: 'UTC' }),
  } as unknown as SettingsService);
  const posting = new PostingService(sequences);
  const rule = { allowNegativeStock: false };
  const date = today();
  const branchId = branch.id;

  await prisma.$transaction(
    async (tx) => {
      const supplier =
        (await tx.contact.findFirst({ where: { phone: SUPPLIER.phone } })) ??
        (await tx.contact.create({
          data: {
            ...SUPPLIER,
            isSupplier: true,
            origin: ContactOrigin.PEOPLE_CUSTOMER,
            type: ContactType.SUPPLIER,
          },
        }));
      await tx.contactBranch.createMany({
        data: [{ contactId: supplier.id, branchId }],
        skipDuplicates: true,
      });

      const lines = [
        ...[1, 2, 3].map((n) => ({
          id: randomUUID(),
          variantId: phone.id,
          serial: `35917000000000${n}` as string | null,
          quantity: 1,
          unitPrice: new Decimal(21500),
        })),
        {
          id: randomUUID(),
          variantId: charger.id,
          serial: null,
          quantity: 10,
          unitPrice: new Decimal(1450),
        },
      ];
      const shippingCost = new Decimal(500);
      const totals = computeTotals(lines, {
        discountType: null,
        discountValue: new Decimal(0),
        taxAmount: new Decimal(0),
        shippingCost,
      });
      const costs = landedCosts(lines, totals.grandTotal);
      const purchaseId = randomUUID();
      const purchase = await sequences.next(tx, DocumentType.PURCHASE);
      await postStock(
        tx,
        {
          type: 'PURCHASE',
          id: purchaseId,
          userId: admin.id,
          details: { number: purchase.number },
        },
        lines.map((line, i) => ({
          kind: 'in',
          branchId,
          variantId: line.variantId,
          reason: StockReason.PURCHASE,
          quantity: line.quantity,
          unitCost: costs[i].div(line.quantity),
          serials: line.serial ? [line.serial] : undefined,
          sourceLineId: line.id,
        })),
        rule,
      );
      const units = await tx.serialUnit.findMany({
        where: { serial: { in: lines.flatMap((l) => l.serial ?? []) } },
      });
      const unitId = (serial: string | null) =>
        units.find((u) => u.serial === serial)?.id ?? null;
      const bought = await posting.post(tx, {
        branchId,
        date,
        sourceType: JournalSource.Purchase,
        sourceId: purchaseId,
        reference: purchase.number,
        userId: admin.id,
        lines: purchaseLines(totals.grandTotal, { supplierId: supplier.id }),
      });
      await tx.purchase.create({
        data: {
          id: purchaseId,
          number: purchase.number,
          numberValue: purchase.value,
          branchId,
          supplierId: supplier.id,
          supplierRef: 'DEMO-1001',
          date,
          subTotal: totals.subTotal.toFixed(4),
          shippingCost: shippingCost.toFixed(4),
          grandTotal: totals.grandTotal.toFixed(4),
          paymentStatus: DocPaymentStatus.DUE,
          journalEntryId: bought.id,
          createdById: admin.id,
          items: {
            create: lines.map((line, i) => ({
              id: line.id,
              variantId: line.variantId,
              serialUnitId: unitId(line.serial),
              quantity: line.quantity,
              unitPrice: line.unitPrice.toFixed(4),
              landedCost: costs[i].toFixed(4),
              returnedQty: i === 0 ? 1 : 0,
              sortOrder: i + 1,
            })),
          },
        },
      });

      const [phoneLine] = lines;
      const returnId = randomUUID();
      const returnItemId = randomUUID();
      const returned = await sequences.next(tx, DocumentType.PURCHASE_RETURN);
      const { costs: left } = await postStock(
        tx,
        {
          type: 'PURCHASE_RETURN',
          id: returnId,
          userId: admin.id,
          details: { number: returned.number },
        },
        [
          {
            kind: 'out',
            branchId,
            variantId: phone.id,
            reason: StockReason.PURCHASE_RETURN,
            quantity: 1,
            serialUnitIds: [unitId(phoneLine.serial)!],
            sourceLineId: returnItemId,
          },
        ],
        rule,
      );
      const entry = await posting.post(tx, {
        branchId,
        date,
        sourceType: JournalSource.PurchaseReturn,
        sourceId: returnId,
        reference: returned.number,
        userId: admin.id,
        lines: purchaseReturnLines(supplier.id, phoneLine.unitPrice, left[0]),
      });
      await tx.purchaseReturn.create({
        data: {
          id: returnId,
          number: returned.number,
          numberValue: returned.value,
          branchId,
          supplierId: supplier.id,
          date,
          note: 'Dead on arrival (demo)',
          subTotal: phoneLine.unitPrice.toFixed(4),
          grandTotal: phoneLine.unitPrice.toFixed(4),
          paymentStatus: DocPaymentStatus.DUE,
          journalEntryId: entry.id,
          createdById: admin.id,
          items: {
            create: [
              {
                id: returnItemId,
                purchaseItemId: phoneLine.id,
                variantId: phone.id,
                serialUnitId: unitId(phoneLine.serial),
                quantity: 1,
                unitPrice: phoneLine.unitPrice.toFixed(4),
                cost: left[0].toFixed(4),
                sortOrder: 1,
              },
            ],
          },
        },
      });
    },
    { timeout: 30_000 },
  );
}
