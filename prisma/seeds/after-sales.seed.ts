import { randomUUID } from 'node:crypto';
import {
  DocPaymentStatus,
  DocumentType,
  type PrismaClient,
  SaleItemKind,
  StockReason,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { JournalSource } from '../../src/modules/accounting/ledger/journal-sources.js';
import {
  credit,
  debit,
} from '../../src/modules/accounting/ledger/posting-rules.js';
import { PostingService } from '../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import { postStock } from '../../src/modules/inventory/ledger/ledger.js';
import { shareOf } from '../../src/modules/sales/return-math.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const POLICIES = [
  {
    title: 'Official warranty',
    duration: '1 Year',
    description: 'Repair by the brand service centre.',
  },
  {
    title: 'Replacement warranty',
    duration: '7 Days',
    description: 'For manufacturing faults, with the box and invoice.',
  },
];

/**
 * Demo returns and after-sales records for local development, built on the
 * demo sale: one charger brought back and taken off what the customer owes,
 * and a claim on the phone. Each part is skipped once its table has rows.
 */
export async function seedAfterSales(prisma: PrismaClient): Promise<void> {
  // Numbers read only the company's time zone, and these carry no date.
  const sequences = new DocumentSequenceService({
    get: () => Promise.resolve({ timeZone: 'UTC' }),
  } as unknown as SettingsService);
  console.log('[SEED] Seeding demo returns, warranty and verifications...');
  await seedReturn(prisma, sequences);

  if ((await prisma.warrantyPolicy.count()) === 0) {
    await prisma.warrantyPolicy.createMany({ data: POLICIES });
  }
  if ((await prisma.warrantyRequest.count()) === 0) {
    await prisma.$transaction(async (tx) => {
      const { value, number } = await sequences.next(
        tx,
        DocumentType.WARRANTY_REQUEST,
      );
      await tx.warrantyRequest.create({
        data: {
          number,
          numberValue: value,
          name: 'Demo Customer',
          phone: '+8801700000018',
          productName: 'Anker 20W USB-C Charger',
          message: 'The charger gets hot and stops charging.',
        },
      });
    });
  }
  if ((await prisma.warrantyClaim.count()) === 0) {
    const sold = await prisma.saleItem.findFirst({
      where: {
        serialUnitId: { not: null },
        returnedQty: 0,
        kind: SaleItemKind.STOCK,
        sale: { note: 'Demo sale', deletedAt: null },
      },
    });
    if (sold) {
      await prisma.warrantyClaim.create({
        data: {
          serialUnitId: sold.serialUnitId!,
          saleItemId: sold.id,
          reason: 'The speaker crackles.',
          warrantyUntil: sold.warrantyUntil,
          isWithinWarranty:
            sold.warrantyUntil !== null && sold.warrantyUntil >= new Date(),
        },
      });
    }
  }
  if ((await prisma.productVerification.count()) === 0) {
    const [product, area] = await Promise.all([
      prisma.product.findFirst({ where: { slug: 'anker-20w-usb-c-charger' } }),
      prisma.area.findFirst({ orderBy: { id: 'asc' } }),
    ]);
    await prisma.productVerification.create({
      data: {
        name: 'Demo Customer',
        phone: '+8801700000018',
        productId: product?.id,
        barcode: '0194644000000',
        shopName: 'Corner Gadgets',
        address: 'House 5, Road 2',
        districtId: area?.districtId,
        areaId: area?.id,
      },
    });
  }
}

async function seedReturn(
  prisma: PrismaClient,
  sequences: DocumentSequenceService,
): Promise<void> {
  if ((await prisma.saleReturn.count()) > 0) return;
  const item = await prisma.saleItem.findFirst({
    where: {
      serialUnitId: null,
      quantity: { gt: 1 },
      returnedQty: 0,
      kind: SaleItemKind.STOCK,
      sale: {
        note: 'Demo sale',
        deletedAt: null,
        paymentStatus: DocPaymentStatus.DUE,
      },
    },
    include: { sale: true },
  });
  if (!item) return;
  const { sale } = item;
  const line = { quantity: item.quantity, returned: 0 };
  const total = shareOf(new Decimal(item.lineTotal.toString()), line, 1);
  const unitCost = shareOf(
    new Decimal((item.cost ?? 0).toString()),
    line,
    1,
    4,
  );
  const id = randomUUID();
  const itemId = randomUUID();
  await prisma.$transaction(
    async (tx) => {
      const { value, number } = await sequences.next(
        tx,
        DocumentType.SALE_RETURN,
      );
      const { costs } = await postStock(
        tx,
        {
          type: 'SALE_RETURN',
          id,
          userId: sale.createdById,
          details: { number },
        },
        [
          {
            kind: 'in',
            branchId: sale.branchId,
            variantId: item.variantId,
            reason: StockReason.SALE_RETURN,
            quantity: 1,
            unitCost,
            sourceLineId: itemId,
          },
        ],
        { allowNegativeStock: false },
      );
      const entry = await new PostingService(sequences).post(tx, {
        branchId: sale.branchId,
        date: sale.date,
        sourceType: JournalSource.SaleReturn,
        sourceId: id,
        reference: number,
        userId: sale.createdById,
        lines: [
          debit({ system: SystemAccount.SALES_RETURNS }, total),
          credit({ system: SystemAccount.RECEIVABLES }, total, {
            contactId: sale.customerId,
          }),
          debit({ system: SystemAccount.INVENTORY }, costs[0]),
          credit({ system: SystemAccount.COST_OF_GOODS_SOLD }, costs[0]),
        ].filter((l) => l.debit.gt(0) || l.credit.gt(0)),
      });
      await tx.saleReturn.create({
        data: {
          id,
          number,
          numberValue: value,
          branchId: sale.branchId,
          customerId: sale.customerId,
          date: sale.date,
          subTotal: total.toFixed(4),
          grandTotal: total.toFixed(4),
          settledAmount: total.toFixed(4),
          paymentStatus: DocPaymentStatus.PAID,
          note: 'Demo return',
          journalEntryId: entry.id,
          createdById: sale.createdById,
          items: {
            create: {
              id: itemId,
              saleItemId: item.id,
              variantId: item.variantId,
              quantity: 1,
              lineTotal: total.toFixed(4),
              cost: costs[0].toFixed(4),
              sortOrder: 1,
            },
          },
          settlements: {
            create: {
              saleId: sale.id,
              date: sale.date,
              amount: total.toFixed(4),
              createdById: sale.createdById,
            },
          },
        },
      });
      await tx.saleItem.update({
        where: { id: item.id },
        data: { returnedQty: 1 },
      });
      await tx.sale.update({
        where: { id: sale.id },
        data: {
          paidAmount: total.toFixed(4),
          paymentStatus: DocPaymentStatus.PARTIALLY_PAID,
        },
      });
    },
    { timeout: 30_000 },
  );
}
