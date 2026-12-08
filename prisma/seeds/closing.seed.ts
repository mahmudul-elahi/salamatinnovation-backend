import {
  BankRecordType,
  DayClosingStatus,
  PaymentMethodType,
  type PrismaClient,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { paymentMethodAccountId } from '../../src/modules/accounting/ledger/chart.js';
import { JournalSource } from '../../src/modules/accounting/ledger/journal-sources.js';
import {
  credit,
  debit,
} from '../../src/modules/accounting/ledger/posting-rules.js';
import { PostingService } from '../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const BANK = 'City Bank current account';

/**
 * Demo closing data for local development: cash taken from Gulshan to the
 * bank, and a submitted count of that day. Nothing is locked, so every date
 * stays usable. Each part is skipped once its table has rows.
 */
export async function seedClosing(prisma: PrismaClient): Promise<void> {
  const [admin, branch, cash] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.branch.findUnique({ where: { code: 'GUL-01' } }),
    prisma.paymentMethod.findFirst({
      where: {
        type: PaymentMethodType.CASH,
        directorId: null,
        isActive: true,
        branches: { none: {} },
      },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  if (!admin || !branch || !cash) {
    console.log('[SEED] Demo branch or cash missing; skipping closing.');
    return;
  }
  console.log('[SEED] Seeding demo bank records and day closing...');
  const branchId = branch.id;
  const date = new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);

  if ((await prisma.bankRecord.count()) === 0) {
    const bank = await prisma.paymentMethod.upsert({
      where: { name: BANK },
      update: {},
      create: { name: BANK, type: PaymentMethodType.BANK },
    });
    // Numbers read only the company's time zone, and these carry no date.
    const posting = new PostingService(
      new DocumentSequenceService({
        get: () => Promise.resolve({ timeZone: 'UTC' }),
      } as unknown as SettingsService),
    );
    const amount = new Decimal(50000);
    await prisma.$transaction(async (tx) => {
      const entry = await posting.post(tx, {
        branchId,
        date,
        sourceType: JournalSource.BankDeposit,
        reference: 'SLIP-1001',
        memo: `${cash.name} to ${bank.name}`,
        userId: admin.id,
        lines: [
          debit(
            { accountId: await paymentMethodAccountId(tx, bank.id) },
            amount,
            { paymentMethodId: bank.id },
          ),
          credit(
            { accountId: await paymentMethodAccountId(tx, cash.id) },
            amount,
            { paymentMethodId: cash.id },
          ),
        ],
      });
      const record = await tx.bankRecord.create({
        data: {
          branchId,
          date,
          type: BankRecordType.DEPOSIT,
          bankMethodId: bank.id,
          otherMethodId: cash.id,
          amount: amount.toFixed(4),
          reference: 'SLIP-1001',
          journalEntryId: entry.id,
          createdById: admin.id,
        },
      });
      await tx.journalEntry.update({
        where: { id: entry.id },
        data: { sourceId: record.id },
      });
    });
  }

  if ((await prisma.dayClosing.count()) === 0) {
    const balances = await prisma.journalLine.groupBy({
      by: ['paymentMethodId'],
      where: { branchId, paymentMethodId: { not: null }, date: { lte: date } },
      _sum: { debit: true, credit: true },
    });
    await prisma.dayClosing.create({
      data: {
        branchId,
        date,
        status: DayClosingStatus.SUBMITTED,
        note: 'Demo count',
        preparedById: admin.id,
        preparedAt: new Date(),
        counts: {
          create: balances.map(({ paymentMethodId, _sum }) => {
            const held = new Decimal(String(_sum.debit ?? 0)).minus(
              String(_sum.credit ?? 0),
            );
            return {
              paymentMethodId: paymentMethodId!,
              expected: held.toFixed(4),
              counted: Decimal.max(held, 0).toFixed(4),
            };
          }),
        },
      },
    });
  }
}
