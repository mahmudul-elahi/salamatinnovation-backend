import { randomUUID } from 'node:crypto';
import {
  ContactOrigin,
  ContactType,
  DocPaymentStatus,
  DocumentType,
  type PrismaClient,
  SaleItemKind,
  SerialStatus,
  StockReason,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { sum } from '../../src/modules/accounting/ledger/allocation.js';
import { JournalSource } from '../../src/modules/accounting/ledger/journal-sources.js';
import { PostingService } from '../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import { postStock } from '../../src/modules/inventory/ledger/ledger.js';
import {
  lineAmounts,
  saleLines,
  saleTotals,
} from '../../src/modules/sales/sale-math.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const CUSTOMER = { name: 'Demo Customer', phone: '+8801700000018' };

/**
 * A demo sale for local development: one of the phones from the demo
 * purchase and two chargers, sold in Gulshan and still due. Runs once:
 * skipped when any sale exists.
 */
export async function seedSales(prisma: PrismaClient): Promise<void> {
  if ((await prisma.sale.count()) > 0) {
    console.log('[SEED] Sales already recorded; skipping the demo sale.');
    return;
  }
  const [admin, branch] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.branch.findFirst({ where: { code: 'GUL-01' } }),
  ]);
  const unit = await prisma.serialUnit.findFirst({
    where: {
      serial: { startsWith: '35917000000000' },
      status: SerialStatus.IN_STOCK,
      branchId: branch?.id,
    },
    orderBy: { serial: 'asc' },
  });
  const charger = await prisma.productVariant.findFirst({
    where: {
      product: { slug: 'anker-20w-usb-c-charger', tracking: TrackingMode.NONE },
      stockLevels: { some: { branchId: branch?.id, quantity: { gte: 2 } } },
    },
    orderBy: { sku: 'asc' },
  });
  if (!admin || !branch || !unit || !charger) {
    console.log('[SEED] Demo stock missing; skipping the demo sale.');
    return;
  }
  console.log('[SEED] Seeding a demo sale...');
  // Numbers read only the company's time zone, and these carry no date.
  const sequences = new DocumentSequenceService({
    get: () => Promise.resolve({ timeZone: 'UTC' }),
  } as unknown as SettingsService);
  const posting = new PostingService(sequences);
  const date = new Date(
    `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`,
  );
  const branchId = branch.id;

  const lines = [
    { variantId: unit.variantId, unit, quantity: 1, price: 24999 },
    { variantId: charger.id, unit: null, quantity: 2, price: 1890 },
  ].map((line) => {
    const terms = {
      kind: SaleItemKind.STOCK,
      quantity: line.quantity,
      unitPrice: new Decimal(line.price),
      discountType: null,
      discountValue: new Decimal(0),
      carePercent: null,
    };
    return { ...line, ...terms, ...lineAmounts(terms), id: randomUUID() };
  });
  const totals = saleTotals(lines, {
    taxPercent: null,
    taxAmount: new Decimal(0),
    shippingCost: new Decimal(0),
    extraCharge: new Decimal(0),
  });

  await prisma.$transaction(
    async (tx) => {
      const customer =
        (await tx.contact.findFirst({ where: { phone: CUSTOMER.phone } })) ??
        (await tx.contact.create({
          data: {
            ...CUSTOMER,
            isCustomer: true,
            origin: ContactOrigin.PEOPLE_CUSTOMER,
            type: ContactType.OFFLINE_CUSTOMER,
          },
        }));
      await tx.contactBranch.createMany({
        data: [{ contactId: customer.id, branchId }],
        skipDuplicates: true,
      });
      const id = randomUUID();
      const { value, number } = await sequences.next(tx, DocumentType.SALE);
      const { costs } = await postStock(
        tx,
        { type: 'SALE', id, userId: admin.id, details: { number } },
        lines.map((line) => ({
          kind: 'out',
          branchId,
          variantId: line.variantId,
          reason: StockReason.SALE,
          quantity: line.quantity,
          serialUnitIds: line.unit ? [line.unit.id] : undefined,
          sourceLineId: line.id,
        })),
        { allowNegativeStock: false },
      );
      const cost = sum(costs);
      const entry = await posting.post(tx, {
        branchId,
        date,
        sourceType: JournalSource.Sale,
        sourceId: id,
        reference: number,
        userId: admin.id,
        lines: saleLines(customer.id, totals, cost),
      });
      await tx.sale.create({
        data: {
          id,
          number,
          numberValue: value,
          branchId,
          customerId: customer.id,
          sellerId: admin.id,
          date,
          subTotal: totals.subTotal.toFixed(4),
          grandTotal: totals.grandTotal.toFixed(4),
          paymentStatus: DocPaymentStatus.DUE,
          costTotal: cost.toFixed(4),
          note: 'Demo sale',
          journalEntryId: entry.id,
          createdById: admin.id,
          items: {
            create: lines.map((line, i) => ({
              id: line.id,
              kind: line.kind,
              variantId: line.variantId,
              serial: line.unit?.serial ?? null,
              serialUnitId: line.unit?.id ?? null,
              quantity: line.quantity,
              unitPrice: line.unitPrice.toFixed(4),
              lineTotal: line.lineTotal.toFixed(4),
              cost: costs[i].toFixed(4),
              sortOrder: i + 1,
            })),
          },
        },
      });
    },
    { timeout: 30_000 },
  );
}
