import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { DayClosingStatus, SystemAccount } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  directorAccountId,
  paymentMethodAccountId,
} from '../../../src/modules/accounting/ledger/chart.js';
import {
  credit,
  debit,
  type DraftLine,
} from '../../../src/modules/accounting/ledger/posting-rules.js';
import { PostingService } from '../../../src/modules/accounting/ledger/posting.service.js';
import { DocumentSequenceService } from '../../../src/modules/document-sequences/document-sequence.service.js';
import type { ImportContext, ImportStep } from '../lib/context.js';
import { appServices } from '../lib/services.js';

/**
 * Laravel's balance per shop and contact (+ they owe us), as its ledger
 * report (CustomerReportController) sums it.
 */
export const CONTACT_BALANCE_SQL = `
    SELECT tenant_id, contact_id, SUM(debit) - SUM(credit) bal FROM (
      SELECT tenant_id, contact_id, grand_total debit, 0 credit FROM sales WHERE deleted_at IS NULL
      UNION ALL SELECT tenant_id, contact_id, 0, grand_total FROM sale_returns WHERE deleted_at IS NULL
      UNION ALL SELECT tenant_id, contact_id, grand_total, 0 FROM purchases p WHERE deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM purchase_items i WHERE i.purchase_id = p.id
                    AND i.purchase_type = 'exchange' AND i.deleted_at IS NULL)
      UNION ALL SELECT tenant_id, contact_id, 0, grand_total FROM purchases WHERE deleted_at IS NULL
      UNION ALL SELECT tenant_id, contact_id, grand_total, 0 FROM purchase_returns WHERE deleted_at IS NULL
      UNION ALL SELECT tenant_id, contact_id, debit, credit FROM ledgers
    ) x GROUP BY tenant_id, contact_id`;

/** Journal source of the opening entries, so a second run sees them. */
export const OPENING_ENTRY = 'LEGACY_OPENING';
export const OPENING_MONEY_ENTRY = 'LEGACY_OPENING_MONEY';

const ZERO = new Decimal(0);
const dec = (v: unknown) => new Decimal(String(v ?? 0)).toDecimalPlaces(4);

/**
 * The cut-over day (LEGACY_CUTOVER_DATE, YYYY-MM-DD; default today in
 * Dhaka): opening entries are dated on it and the day before is locked.
 */
export function cutoverDate(): Date {
  const given = process.env.LEGACY_CUTOVER_DATE;
  const day =
    given ??
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dhaka' }).format(
      new Date(),
    );
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
    throw new Error(`LEGACY_CUTOVER_DATE must be YYYY-MM-DD, not "${day}".`);
  }
  return new Date(`${day}T00:00:00Z`);
}

/**
 * One opening entry per shop, dated the cut-over day, against Opening
 * balances: the stock on the shelf at cost (from the stock step), each
 * contact's balance as Laravel's ledger report works it out (sales and
 * purchase returns, exchange purchases and debits; less sale returns,
 * purchases and credits), split into its advance (Laravel advance_credits)
 * and the rest owed either way, and each director's balance (deposits less
 * withdrawals, as Laravel's director screen). Laravel never kept what each
 * payment method held, so cash, bank and wallet balances come from a file
 * the owners fill in from their count (LEGACY_MONEY_FILE): the first run
 * writes it, a run with it filled in posts it. The day before the
 * cut-over is then locked in every shop, so imported history can't be
 * changed or posted to; returns and payments against it are new events.
 */
export const openingStep: ImportStep = {
  name: 'opening',
  description: 'opening journal per shop and the lock before the cut-over',
  async run(ctx) {
    const date = cutoverDate();
    const { settings } = appServices(ctx.prisma);
    const posting = new PostingService(new DocumentSequenceService(settings));
    const branches = await ctx.ids.of('tenants');
    const contacts = await contactBalances(ctx);
    const directors = await directorBalances(ctx);
    for (const [tenant, branchId] of branches) {
      await openBranch(
        ctx,
        posting,
        date,
        Number(tenant),
        branchId,
        contacts,
        directors,
      );
    }
    await money(ctx, posting, date);
    await lock(ctx, date);
  },
};

type Balances = Map<
  string,
  Map<string, { balance: Decimal; customerAdv: Decimal; supplierAdv: Decimal }>
>;

/** branch → contact → balance (+ they owe us) and advance pots. */
async function contactBalances({
  legacy,
  ids,
  report,
}: ImportContext): Promise<Balances> {
  const contacts = await ids.of('contacts');
  const branches = await ids.of('tenants');
  const out: Balances = new Map();
  const slot = (tenant: number, contact: number) => {
    const branchId = branches.get(String(tenant));
    const contactId = contacts.get(String(contact));
    if (!branchId || !contactId) return null;
    const perBranch = out.get(branchId) ?? new Map();
    out.set(branchId, perBranch);
    const row = perBranch.get(contactId) ?? {
      balance: ZERO,
      customerAdv: ZERO,
      supplierAdv: ZERO,
    };
    perBranch.set(contactId, row);
    return row;
  };
  let lost = ZERO;
  for (const r of await legacy.rows<{
    tenant_id: number;
    contact_id: number;
    bal: string;
  }>(CONTACT_BALANCE_SQL)) {
    const row = slot(r.tenant_id, r.contact_id);
    if (!row) {
      lost = lost.plus(dec(r.bal).abs());
      continue;
    }
    row.balance = row.balance.plus(dec(r.bal));
  }
  for (const a of await legacy.rows<{
    tenant_id: number;
    contact_id: number;
    type: string;
    amount: string;
  }>(
    'SELECT tenant_id, contact_id, type, SUM(amount) amount FROM advance_credits GROUP BY 1, 2, 3',
  )) {
    const row = slot(a.tenant_id, a.contact_id);
    if (!row) continue;
    if (a.type === 'receivable' || a.type === 'used')
      row.customerAdv = row.customerAdv.plus(dec(a.amount));
    else row.supplierAdv = row.supplierAdv.plus(dec(a.amount));
  }
  if (lost.gt(0)) {
    report.problem(
      'Contact balances of a shop or contact not imported: left out',
      `${lost.toFixed(2)} in all`,
    );
  }
  return out;
}

/** branch → director user → deposits less withdrawals. */
async function directorBalances({ legacy, ids, report }: ImportContext) {
  const users = await ids.of('users');
  const branches = await ids.of('tenants');
  const out = new Map<string, Map<string, Decimal>>();
  for (const r of await legacy.rows<{
    tenant_id: number;
    user_id: number;
    total: string;
  }>(`
    SELECT tenant_id, user_id, SUM(total) total FROM (
      SELECT tenant_id, user_id, amount total FROM investments WHERE deleted_at IS NULL
      UNION ALL SELECT tenant_id, user_id, -amount FROM incomes
    ) x GROUP BY tenant_id, user_id`)) {
    const branchId = branches.get(String(r.tenant_id));
    const userId = users.get(String(r.user_id));
    if (!branchId || !userId) {
      report.problem(
        'Director balance of a shop or user not imported: left out',
        `${r.total}`,
      );
      continue;
    }
    const perBranch = out.get(branchId) ?? new Map<string, Decimal>();
    perBranch.set(userId, (perBranch.get(userId) ?? ZERO).plus(dec(r.total)));
    out.set(branchId, perBranch);
  }
  return out;
}

async function openBranch(
  { prisma, report }: ImportContext,
  posting: PostingService,
  date: Date,
  tenant: number,
  branchId: string,
  contacts: Balances,
  directors: Map<string, Map<string, Decimal>>,
) {
  if (
    await prisma.journalEntry.count({
      where: { branchId, sourceType: OPENING_ENTRY },
    })
  )
    return;
  const lines: DraftLine[] = [];
  const stock = await prisma.stockLevel.aggregate({
    where: { branchId },
    _sum: { value: true },
  });
  const stockValue = dec(stock._sum.value ?? 0);
  if (stockValue.gt(0))
    lines.push(debit({ system: SystemAccount.INVENTORY }, stockValue));

  const flags = new Map(
    (
      await prisma.contact.findMany({
        where: { id: { in: [...(contacts.get(branchId)?.keys() ?? [])] } },
        select: { id: true, isSupplier: true },
      })
    ).map((c) => [c.id, c.isSupplier]),
  );
  for (const [contactId, c] of contacts.get(branchId) ?? []) {
    const extra = { contactId };
    if (c.customerAdv.gt(0)) {
      lines.push(
        credit(
          { system: SystemAccount.CUSTOMER_ADVANCES },
          c.customerAdv,
          extra,
        ),
      );
    }
    if (c.supplierAdv.gt(0)) {
      lines.push(
        debit(
          { system: SystemAccount.SUPPLIER_ADVANCES },
          c.supplierAdv,
          extra,
        ),
      );
    }
    // What is left once the advances are taken out: + they owe us.
    const rest = c.balance
      .plus(c.customerAdv.gt(0) ? c.customerAdv : 0)
      .minus(c.supplierAdv.gt(0) ? c.supplierAdv : 0);
    if (rest.gt(0)) {
      lines.push(debit({ system: SystemAccount.RECEIVABLES }, rest, extra));
    } else if (rest.lt(0)) {
      lines.push(
        credit(
          {
            system: flags.get(contactId)
              ? SystemAccount.PAYABLES
              : SystemAccount.CUSTOMER_ADVANCES,
          },
          rest.neg(),
          extra,
        ),
      );
    }
  }
  for (const [directorId, balance] of directors.get(branchId) ?? []) {
    if (balance.isZero()) continue;
    const account = { accountId: await directorAccountId(prisma, directorId) };
    lines.push(
      balance.gt(0) ? credit(account, balance) : debit(account, balance.neg()),
    );
  }
  if (lines.length === 0) return;
  const debits = lines.reduce((s, l) => s.plus(l.debit), ZERO);
  const credits = lines.reduce((s, l) => s.plus(l.credit), ZERO);
  const diff = debits.minus(credits);
  if (!diff.isZero()) {
    const equity = { system: SystemAccount.OPENING_BALANCES };
    lines.push(diff.gt(0) ? credit(equity, diff) : debit(equity, diff.neg()));
  }
  await prisma.$transaction(
    (tx) =>
      posting.post(tx, {
        branchId,
        date,
        sourceType: OPENING_ENTRY,
        sourceId: branchId,
        reference: 'OPENING',
        memo: `Balances brought in from the old system (shop ${tenant})`,
        userId: null,
        lines,
      }),
    { timeout: 120_000 },
  );
  report.count('opening entries', 1);
  report.count('opening lines', lines.length);
}

interface MoneyRow {
  branch: string;
  method: string;
  balance: string;
}

/** Cash, bank and wallet balances from the owners' count. */
async function money(
  { prisma, report }: ImportContext,
  posting: PostingService,
  date: Date,
) {
  const file = process.env.LEGACY_MONEY_FILE;
  if (!file) {
    report.problem(
      'Payment method balances: Laravel never kept them',
      'set LEGACY_MONEY_FILE to a path; the first run writes the form to fill in',
    );
    return;
  }
  const branches = await prisma.branch.findMany({
    select: { id: true, code: true },
  });
  const methods = await prisma.paymentMethod.findMany({
    where: { directorId: null, isActive: true },
    select: { id: true, name: true, branches: { select: { branchId: true } } },
    orderBy: { name: 'asc' },
  });
  if (!existsSync(file)) {
    const rows: MoneyRow[] = [];
    for (const b of branches) {
      for (const m of methods) {
        if (m.branches.length && !m.branches.some((x) => x.branchId === b.id))
          continue;
        rows.push({ branch: b.code, method: m.name, balance: '0' });
      }
    }
    writeFileSync(file, `${JSON.stringify(rows, null, 2)}\n`);
    report.problem(
      'Payment method balances: form written, fill it in and run again',
      file,
    );
    return;
  }
  const rows = JSON.parse(readFileSync(file, 'utf8')) as MoneyRow[];
  const byBranch = new Map<string, DraftLine[]>();
  for (const r of rows) {
    const amount = dec(r.balance);
    if (amount.isZero()) continue;
    const branch = branches.find((b) => b.code === r.branch);
    const method = methods.find((m) => m.name === r.method);
    if (!branch || !method) {
      report.problem(
        'Payment method balance for an unknown shop or method',
        `${r.branch} / ${r.method}`,
      );
      continue;
    }
    const account = {
      accountId: await paymentMethodAccountId(prisma, method.id),
    };
    const extra = { paymentMethodId: method.id };
    const lines = byBranch.get(branch.id) ?? [];
    lines.push(
      amount.gt(0)
        ? debit(account, amount, extra)
        : credit(account, amount.neg(), extra),
    );
    byBranch.set(branch.id, lines);
  }
  for (const [branchId, lines] of byBranch) {
    if (
      await prisma.journalEntry.count({
        where: { branchId, sourceType: OPENING_MONEY_ENTRY },
      })
    ) {
      continue;
    }
    const net = lines.reduce((s, l) => s.plus(l.debit).minus(l.credit), ZERO);
    const equity = { system: SystemAccount.OPENING_BALANCES };
    lines.push(net.gt(0) ? credit(equity, net) : debit(equity, net.neg()));
    await prisma.$transaction((tx) =>
      posting.post(tx, {
        branchId,
        date,
        sourceType: OPENING_MONEY_ENTRY,
        sourceId: branchId,
        reference: 'OPENING',
        memo: 'Cash, bank and wallet balances counted at the cut-over',
        userId: null,
        lines,
      }),
    );
    report.count('opening money entries', 1);
  }
}

/** Locks the day before the cut-over in every shop. */
async function lock({ prisma, report }: ImportContext, date: Date) {
  const day = new Date(date.getTime() - 86_400_000);
  for (const b of await prisma.branch.findMany({ select: { id: true } })) {
    const done = await prisma.dayClosing.findUnique({
      where: { branchId_date: { branchId: b.id, date: day } },
    });
    if (done) continue;
    await prisma.dayClosing.create({
      data: {
        branchId: b.id,
        date: day,
        status: DayClosingStatus.LOCKED,
        note: 'Old system history: locked at the cut-over',
        preparedAt: new Date(),
        approvedAt: new Date(),
      },
    });
    report.count('shops locked before the cut-over');
  }
}
