import { randomBytes } from 'node:crypto';
import { hash } from '@node-rs/bcrypt';
import {
  AccountType,
  DocPaymentStatus,
  DocumentType,
  MoneyEntryKind,
  type PrismaClient,
  SystemAccount,
  UserKind,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  directorAccountId,
  nextChild,
  paymentMethodAccountId,
} from '../../src/modules/accounting/ledger/chart.js';
import { PostingService } from '../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../src/modules/document-sequences/document-sequence.service.js';
import {
  KIND_RULES,
  moneyEntryLines,
} from '../../src/modules/finance/money-entry-rules.js';
import type { SettingsService } from '../../src/modules/settings/settings.service.js';

const CATEGORIES = [
  {
    group: SystemAccount.EXPENSES,
    type: AccountType.EXPENSE,
    names: [
      'Shop rent',
      'Electricity and utilities',
      'Employee conveyance (TA, DA)',
      'Entertainment and client treats',
      'Small tools and accessories',
    ],
  },
  {
    group: SystemAccount.OTHER_INCOME,
    type: AccountType.INCOME,
    names: ['Commission', 'Scrap and packaging sales'],
  },
];

const DIRECTOR_EMAIL = 'director@salamatinnovation.com';

const ENTRIES: {
  kind: MoneyEntryKind;
  title: string;
  amount: string;
  category?: string;
  due?: boolean;
}[] = [
  { kind: 'DIRECTOR_DEPOSIT', title: 'Opening capital', amount: '500000' },
  {
    kind: 'EXPENSE',
    title: 'Shop rent',
    amount: '45000',
    category: 'Shop rent',
  },
  {
    kind: 'EXPENSE',
    title: 'Electricity bill',
    amount: '8200',
    category: 'Electricity and utilities',
    due: true,
  },
  {
    kind: 'INCOME',
    title: 'bKash agent commission',
    amount: '1500',
    category: 'Commission',
  },
  { kind: 'DIRECTOR_WITHDRAWAL', title: 'Personal draw', amount: '20000' },
];

const today = () =>
  new Date(`${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`);

/**
 * Demo finance data for local development: expense and income categories,
 * a director linked to Gulshan (no known password), one entry of each kind
 * there, and a draft cash transfer to Dhanmondi. Runs once: skipped when
 * any entry exists.
 */
export async function seedFinance(prisma: PrismaClient): Promise<void> {
  if ((await prisma.moneyEntry.count()) > 0) {
    console.log('[SEED] Expenses already recorded; skipping demo finance.');
    return;
  }
  console.log('[SEED] Seeding demo finance data...');
  const [admin, branches, cash, role] = await Promise.all([
    prisma.user.findFirst({ where: { isSuperAdmin: true } }),
    prisma.branch.findMany({ where: { code: { in: ['GUL-01', 'DHN-01'] } } }),
    prisma.paymentMethod.findFirst({
      where: { type: 'CASH', directorId: null, isActive: true },
      orderBy: { createdAt: 'asc' },
    }),
    prisma.role.findFirst({ where: { name: 'Accountant' } }),
  ]);
  const gulshan = branches.find((b) => b.code === 'GUL-01');
  const dhanmondi = branches.find((b) => b.code === 'DHN-01');
  if (!admin || !gulshan || !dhanmondi || !cash || !role) {
    console.log(
      '[SEED] Demo branches, roles or cash missing; skipping finance.',
    );
    return;
  }
  // Numbers read only the company's time zone, and these carry no date.
  const sequences = new DocumentSequenceService({
    get: () => Promise.resolve({ timeZone: 'UTC' }),
  } as unknown as SettingsService);
  const posting = new PostingService(sequences);
  const password = await hash(randomBytes(32).toString('base64url'));

  await prisma.$transaction(
    async (tx) => {
      const categories = new Map<string, string>();
      for (const { group, type, names } of CATEGORIES) {
        for (const name of names) {
          const { parentId, code } = await nextChild(tx, group);
          const account =
            (await tx.account.findFirst({ where: { parentId, name } })) ??
            (await tx.account.create({ data: { code, name, type, parentId } }));
          categories.set(name, account.id);
        }
      }
      const director = await tx.user.upsert({
        where: { email: DIRECTOR_EMAIL },
        update: {},
        create: {
          email: DIRECTOR_EMAIL,
          password,
          name: 'Shahidul Islam',
          title: 'Managing Director',
          kind: UserKind.DIRECTOR,
          roleId: role.id,
        },
      });
      await tx.directorBranch.createMany({
        data: [{ directorId: director.id, branchId: gulshan.id }],
        skipDuplicates: true,
      });

      const money = { accountId: await paymentMethodAccountId(tx, cash.id) };
      for (const entry of ENTRIES) {
        const rule = KIND_RULES[entry.kind];
        const accountId = entry.category
          ? categories.get(entry.category)!
          : await directorAccountId(tx, director.id);
        const amount = new Decimal(entry.amount);
        const { value, number } = await sequences.next(tx, rule.docType);
        const posted = await posting.post(tx, {
          branchId: gulshan.id,
          date: today(),
          sourceType: rule.source,
          reference: number,
          memo: entry.title,
          userId: admin.id,
          lines: moneyEntryLines({
            kind: entry.kind,
            account: { accountId },
            money: entry.due ? null : money,
            paymentMethodId: entry.due ? null : cash.id,
            contactId: null,
            amount,
          }),
        });
        const saved = await tx.moneyEntry.create({
          data: {
            number,
            numberValue: value,
            kind: entry.kind,
            branchId: gulshan.id,
            accountId,
            directorId: entry.category ? null : director.id,
            title: entry.title,
            date: today(),
            amount: amount.toFixed(4),
            paidAmount: entry.due ? 0 : amount.toFixed(4),
            paymentStatus: entry.due
              ? DocPaymentStatus.DUE
              : DocPaymentStatus.PAID,
            paymentMethodId: entry.due ? null : cash.id,
            journalEntryId: posted.id,
            createdById: admin.id,
          },
        });
        await tx.journalEntry.update({
          where: { id: posted.id },
          data: { sourceId: saved.id },
        });
      }

      const { value, number } = await sequences.next(
        tx,
        DocumentType.CASH_TRANSFER,
      );
      await tx.cashTransfer.create({
        data: {
          number,
          numberValue: value,
          fromBranchId: gulshan.id,
          toBranchId: dhanmondi.id,
          fromPaymentMethodId: cash.id,
          toPaymentMethodId: cash.id,
          amount: '14500',
          date: today(),
          note: 'Change for the till (demo)',
          createdById: admin.id,
        },
      });
    },
    { timeout: 30_000 },
  );
}
