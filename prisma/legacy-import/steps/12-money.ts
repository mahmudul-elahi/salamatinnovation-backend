import {
  AccountType,
  ApprovalStatus,
  DocPaymentStatus,
  MoneyEntryKind,
  PaymentMethodType,
  SystemAccount,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  directorAccountId,
  nextChild,
} from '../../../src/modules/accounting/ledger/chart.js';
import { PostingService } from '../../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../../src/modules/document-sequences/document-sequence.service.js';
import { formatDocumentNumber } from '../../../src/modules/document-sequences/document-types.js';
import {
  KIND_RULES,
  moneyEntryLines,
} from '../../../src/modules/finance/money-entry-rules.js';
import {
  date,
  text,
  type ImportContext,
  type ImportStep,
} from '../lib/context.js';
import { raiseSequence } from '../lib/sequences.js';
import { appServices } from '../lib/services.js';

const OPENING = { system: SystemAccount.OPENING_BALANCES } as const;

interface LegacyMoney {
  id: number;
  title: string | null;
  date: Date;
  amount: string;
  note: string | null;
  tenant_id: number;
  created_by: number | null;
  user_id?: number | null;
  contact_id?: number | null;
  expense_category_id?: number | null;
  payment_method_id?: number | null;
  created_at: Date | null;
}

/**
 * Laravel's expenses and its director deposits (`investments`) and
 * withdrawals (`incomes`), each a money entry dated its own day with its
 * own journal entry, as the app makes them. The money side is Opening
 * balances, not a payment method: cash, bank and wallet balances are the
 * owners' count at the cut-over, so history must not move them. Director
 * balances are thereby the sum of their deposits and withdrawals, as in
 * Laravel. Every Laravel expense says "due" (the status was never kept up;
 * most have no payment method), so they come in paid. Cash transfers
 * between shops are kept as approved documents without entries. Runs
 * before the lock, which refuses postings on these days.
 */
export const moneyStep: ImportStep = {
  name: 'money',
  description: 'expenses, director deposits and withdrawals, cash transfers',
  async run(ctx) {
    const { settings } = appServices(ctx.prisma);
    const posting = new PostingService(new DocumentSequenceService(settings));
    await directorBranches(ctx);
    const categories = await expenseCategories(ctx);
    await entries(ctx, posting, MoneyEntryKind.EXPENSE, 'expenses', categories);
    await entries(
      ctx,
      posting,
      MoneyEntryKind.DIRECTOR_DEPOSIT,
      'investments',
      categories,
    );
    await entries(
      ctx,
      posting,
      MoneyEntryKind.DIRECTOR_WITHDRAWAL,
      'incomes',
      categories,
    );
    await cashTransfers(ctx);
  },
};

/** The shops each director deals with: Laravel shops, categories and entries. */
async function directorBranches({
  prisma,
  legacy,
  ids,
  report,
}: ImportContext) {
  const users = await ids.of('users');
  const branches = await ids.of('tenants');
  const pairs = await legacy.rows<{ user_id: number; tenant_id: number }>(`
    SELECT u.id user_id, tu.tenant_id FROM users u JOIN tenant_user tu ON tu.user_id = u.id WHERE u.role = 'director'
    UNION SELECT director_id, tenant_id FROM income_categories WHERE director_id IS NOT NULL AND tenant_id IS NOT NULL
    UNION SELECT director_id, tenant_id FROM investment_categories WHERE director_id IS NOT NULL AND tenant_id IS NOT NULL
    UNION SELECT user_id, tenant_id FROM incomes WHERE user_id IS NOT NULL
    UNION SELECT user_id, tenant_id FROM investments WHERE user_id IS NOT NULL AND deleted_at IS NULL`);
  const data = pairs
    .map((p) => ({
      directorId: users.get(String(p.user_id)),
      branchId: branches.get(String(p.tenant_id)),
    }))
    .filter(
      (p): p is { directorId: string; branchId: string } =>
        !!p.directorId && !!p.branchId,
    );
  const { count } = await prisma.directorBranch.createMany({
    data,
    skipDuplicates: true,
  });
  report.count('director shop links', count);
}

/** Laravel categories (per shop) become shared ones, merged by name. */
async function expenseCategories({
  prisma,
  legacy,
  ids,
  report,
}: ImportContext) {
  const map = await ids.of('expense_categories');
  const group = await prisma.account.findUniqueOrThrow({
    where: { systemKey: SystemAccount.EXPENSES },
    select: { id: true },
  });
  const byName = new Map(
    (
      await prisma.account.findMany({
        where: { parentId: group.id },
        select: { id: true, name: true },
      })
    ).map((a) => [a.name.toLowerCase(), a.id]),
  );
  const make = async (name: string) => {
    const found = byName.get(name.toLowerCase());
    if (found) return found;
    const id = await prisma.$transaction(async (tx) => {
      const { parentId, code } = await nextChild(tx, SystemAccount.EXPENSES);
      return (
        await tx.account.create({
          data: { code, name, type: AccountType.EXPENSE, parentId },
        })
      ).id;
    });
    byName.set(name.toLowerCase(), id);
    report.count('expense categories');
    return id;
  };
  for (const c of await legacy.rows<{ id: number; name: string }>(
    'SELECT id, name FROM expense_categories ORDER BY id',
  )) {
    if (map.has(String(c.id))) continue;
    await ids.set(
      'expense_categories',
      c.id,
      await make(text(c.name, 150) ?? `Category ${c.id}`),
    );
  }
  return { fallback: () => make('Other (old system)') };
}

async function entries(
  { prisma, legacy, ids, report }: ImportContext,
  posting: PostingService,
  kind: MoneyEntryKind,
  table: 'expenses' | 'investments' | 'incomes',
  categories: { fallback: () => Promise<string> },
) {
  const done = await ids.of(table);
  const branches = await ids.of('tenants');
  const users = await ids.of('users');
  const contacts = await ids.of('contacts');
  const methods = await ids.of('payment_methods');
  const categoryMap = await ids.of('expense_categories');
  const rule = KIND_RULES[kind];
  let top = 0;
  let total = new Decimal(0);
  const where = table === 'investments' ? 'WHERE deleted_at IS NULL' : '';
  for (const m of await legacy.rows<LegacyMoney>(
    `SELECT * FROM ${table} ${where} ORDER BY id`,
  )) {
    top = Math.max(top, m.id);
    if (done.has(String(m.id))) continue;
    const amount = new Decimal(String(m.amount ?? 0)).toDecimalPlaces(4);
    const branchId = branches.get(String(m.tenant_id));
    if (amount.lte(0) || !branchId) {
      report.problem(
        `${rule.label} with no amount or shop: skipped`,
        `${table} #${m.id}`,
      );
      continue;
    }
    const day = date(m.date)!;
    let accountId: string;
    let directorId: string | null = null;
    if (kind === MoneyEntryKind.EXPENSE) {
      accountId =
        (m.expense_category_id
          ? categoryMap.get(String(m.expense_category_id))
          : undefined) ?? (await categories.fallback());
    } else {
      directorId = m.user_id ? (users.get(String(m.user_id)) ?? null) : null;
      if (!directorId) {
        report.problem(
          `${rule.label} of a director not imported: skipped`,
          `${table} #${m.id}`,
        );
        continue;
      }
      accountId = await directorAccountId(prisma, directorId);
    }
    const number = formatDocumentNumber(rule.docType, m.id, day, 'Asia/Dhaka');
    const lines = moneyEntryLines({
      kind,
      account: { accountId },
      money: OPENING,
      paymentMethodId: null,
      contactId: null,
      amount,
    });
    const id = await prisma.$transaction(async (tx) => {
      const entry = await posting.post(tx, {
        branchId,
        date: day,
        sourceType: rule.source,
        reference: number,
        memo: `${text(m.title, 150) ?? rule.label} (old system)`,
        userId: null,
        lines,
      });
      const row = await tx.moneyEntry.create({
        data: {
          number,
          numberValue: m.id,
          kind,
          branchId,
          accountId,
          directorId,
          contactId: m.contact_id
            ? (contacts.get(String(m.contact_id)) ?? null)
            : null,
          title: text(m.title, 191) ?? rule.label,
          date: day,
          amount: amount.toFixed(4),
          paidAmount: amount.toFixed(4),
          paymentStatus: DocPaymentStatus.PAID,
          paymentMethodId: m.payment_method_id
            ? (methods.get(String(m.payment_method_id)) ?? null)
            : null,
          note: text(m.note, 1000),
          journalEntryId: entry.id,
          createdById: m.created_by
            ? (users.get(String(m.created_by)) ?? null)
            : null,
          createdAt: date(m.created_at) ?? undefined,
        },
      });
      await tx.journalEntry.update({
        where: { id: entry.id },
        data: { sourceId: row.id },
      });
      return row.id;
    });
    await ids.set(table, m.id, id);
    total = total.plus(amount);
    report.count(`${rule.label.toLowerCase()}s`);
  }
  await raiseSequence(prisma, rule.docType, top);
  if (total.gt(0))
    report.count(
      `${rule.label.toLowerCase()}s total (whole taka)`,
      Math.round(total.toNumber()),
    );
}

/** Approved transfers between shops, as documents (no entries). */
async function cashTransfers({ prisma, legacy, ids, report }: ImportContext) {
  const done = await ids.of('cash_transfers');
  const branches = await ids.of('tenants');
  const users = await ids.of('users');
  const methods = await prisma.paymentMethod.findMany({
    where: { type: PaymentMethodType.CASH, directorId: null },
    select: { id: true, branches: { select: { branchId: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const cashOf = (branchId: string) =>
    (
      methods.find((m) => m.branches.some((b) => b.branchId === branchId)) ??
      methods.find((m) => m.branches.length === 0)
    )?.id;
  let top = 0;
  for (const t of await legacy.rows<{
    id: number;
    from_tenant_id: number;
    to_tenant_id: number;
    amount: string;
    transfer_date: Date;
    note: string | null;
    reference_no: string | null;
    created_by: number | null;
    approved_by: number | null;
    created_at: Date | null;
    updated_at: Date | null;
  }>('SELECT * FROM cash_transfers WHERE deleted_at IS NULL ORDER BY id')) {
    top = Math.max(top, t.id);
    if (done.has(String(t.id))) continue;
    const from = branches.get(String(t.from_tenant_id));
    const to = branches.get(String(t.to_tenant_id));
    const fromMethod = from ? cashOf(from) : undefined;
    const toMethod = to ? cashOf(to) : undefined;
    if (!from || !to || !fromMethod || !toMethod || from === to) {
      report.problem(
        'Cash transfer without two shops with a cash method: skipped',
        `#${t.id}`,
      );
      continue;
    }
    const day = date(t.transfer_date)!;
    const note =
      [text(t.reference_no), text(t.note)].filter(Boolean).join(' · ') || null;
    const row = await prisma.cashTransfer.create({
      data: {
        number: formatDocumentNumber('CASH_TRANSFER', t.id, day, 'Asia/Dhaka'),
        numberValue: t.id,
        fromBranchId: from,
        toBranchId: to,
        fromPaymentMethodId: fromMethod,
        toPaymentMethodId: toMethod,
        amount: new Decimal(String(t.amount)).toFixed(4),
        date: day,
        status: ApprovalStatus.APPROVED,
        note: note?.slice(0, 1000) ?? null,
        createdById: t.created_by
          ? (users.get(String(t.created_by)) ?? null)
          : null,
        approvedById: t.approved_by
          ? (users.get(String(t.approved_by)) ?? null)
          : null,
        approvedAt: date(t.updated_at),
        createdAt: date(t.created_at) ?? undefined,
      },
    });
    await ids.set('cash_transfers', t.id, row.id);
    report.count('cash transfers (history, no entries)');
  }
  await raiseSequence(prisma, 'CASH_TRANSFER', top);
}
