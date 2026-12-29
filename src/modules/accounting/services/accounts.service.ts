import {
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { type Account, Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import type {
  AccountDto,
  AccountListDto,
  AccountListQueryDto,
  AccountStatementDto,
  StatementQueryDto,
} from '../dto/account.dto.js';
import { contactRefSelect } from '../dto/common.dto.js';
import {
  ensureSystemAccounts,
  isDebitNormal,
  paymentMethodAccountId,
} from '../ledger/chart.js';
import { sourceLabel } from '../ledger/journal-sources.js';
import { isContactAccount } from '../ledger/posting-rules.js';
import { AccountingSupport } from './accounting-support.js';

const text = (value: Decimal.Value) => moneyText(value)!;

interface Totals {
  debit: Decimal;
  credit: Decimal;
}

/**
 * The chart of accounts with balances (a trial balance) and statements of
 * one account. System accounts are made on start-up; payment methods get
 * theirs here too, so the chart lists every method.
 */
@Injectable()
export class AccountsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(AccountsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AccountingSupport,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    try {
      await ensureSystemAccounts(this.prisma);
      await this.syncPaymentMethods();
    } catch (err) {
      // Posting makes what is missing anyway; never stop the app for this.
      this.logger.warn(
        `[ACCOUNTING] Could not prepare the chart of accounts: ${(err as Error).message}`,
      );
    }
  }

  /** Gives every payment method its account. */
  async syncPaymentMethods(): Promise<void> {
    const missing = await this.prisma.paymentMethod.findMany({
      where: { account: null },
      select: { id: true },
    });
    for (const method of missing) {
      await this.prisma.$transaction((tx) =>
        paymentMethodAccountId(tx, method.id),
      );
    }
  }

  async list(
    scope: BranchScope,
    query: AccountListQueryDto,
  ): Promise<AccountListDto> {
    await ensureSystemAccounts(this.prisma);
    await this.syncPaymentMethods();
    const branches = this.support.branches(scope, query.branchId);
    const asOf = query.asOf ? fromCalendarDate(query.asOf) : null;
    const [accounts, sums] = await Promise.all([
      this.prisma.account.findMany({ orderBy: { code: 'asc' } }),
      this.prisma.$queryRaw<
        { accountId: string; debit: string; credit: string }[]
      >`
        SELECT l."accountId", SUM(l.debit)::text AS debit,
               SUM(l.credit)::text AS credit
        FROM journal_lines l
        WHERE ${AccountingSupport.sql(branches, 'l')}
          ${asOf ? Prisma.sql`AND l.date <= ${asOf}` : Prisma.empty}
        GROUP BY l."accountId"`,
    ]);
    const own = new Map<string, Totals>(
      sums.map((s) => [
        s.accountId,
        { debit: new Decimal(s.debit), credit: new Decimal(s.credit) },
      ]),
    );
    const totals = rollUp(accounts, own);

    // Trial balance: each account's balance on its side.
    let debit = new Decimal(0);
    let credit = new Decimal(0);
    for (const account of accounts) {
      const sum = own.get(account.id);
      if (!sum) continue;
      const net = sum.debit.minus(sum.credit);
      if (net.gt(0)) debit = debit.plus(net);
      else credit = credit.plus(net.negated());
    }
    return {
      asOf: query.asOf ?? null,
      items: accounts
        .filter((a) => !query.type || a.type === query.type)
        // A deleted category shows only for days it still has a balance on.
        .filter((a) => {
          const sum = own.get(a.id);
          return !a.deletedAt || (sum && !sum.debit.eq(sum.credit));
        })
        .map((a) => toDto(a, totals.get(a.id))),
      totals: { debit: text(debit), credit: text(credit) },
    };
  }

  /** One account's lines (with its accounts' for a group), running balance. */
  async statement(
    scope: BranchScope,
    id: string,
    query: StatementQueryDto,
  ): Promise<AccountStatementDto> {
    const accounts = await this.prisma.account.findMany();
    const account = accounts.find((a) => a.id === id);
    if (!account) throw new NotFoundException('Account not found.');
    const ids = [id, ...descendants(accounts, id)];
    const branches = this.support.branches(scope, query.branchId);
    const { from, to } = AccountingSupport.period(query);
    const sign = isDebitNormal(account.type) ? 1 : -1;
    const base = [
      Prisma.sql`l."accountId" IN (${Prisma.join(ids)})`,
      AccountingSupport.sql(branches, 'l'),
      ...(query.contactId
        ? [Prisma.sql`l."contactId" = ${query.contactId}`]
        : []),
    ];
    const where = Prisma.join(
      [
        ...base,
        ...(from ? [Prisma.sql`l.date >= ${from}`] : []),
        ...(to ? [Prisma.sql`l.date <= ${to}`] : []),
      ],
      ' AND ',
    );
    const [[opening], [sums], rows] = await Promise.all([
      from
        ? this.prisma.$queryRaw<{ value: string }[]>`
            SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS value
            FROM journal_lines l
            WHERE ${Prisma.join([...base, Prisma.sql`l.date < ${from}`], ' AND ')}`
        : Promise.resolve([{ value: '0' }]),
      this.prisma.$queryRaw<{ count: number; debit: string; credit: string }[]>`
        SELECT COUNT(*)::int AS count,
               COALESCE(SUM(l.debit), 0)::text AS debit,
               COALESCE(SUM(l.credit), 0)::text AS credit
        FROM journal_lines l
        WHERE ${where}`,
      this.prisma.$queryRaw<
        {
          id: string;
          entryId: string;
          number: string;
          reference: string | null;
          date: Date;
          sourceType: string;
          sourceId: string | null;
          memo: string | null;
          branchCode: string;
          contactId: string | null;
          debit: string;
          credit: string;
          running: string;
        }[]
      >`
        SELECT l.id, l."entryId", e.number, e.reference, e.date, e."sourceType",
               e."sourceId", e.memo, b.code AS "branchCode", l."contactId",
               l.debit::text, l.credit::text,
               (SUM(l.debit - l.credit) OVER (
                 ORDER BY e.date, e.seq, l."sortOrder"))::text AS running
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l."entryId"
        JOIN branches b ON b.id = l."branchId"
        WHERE ${where}
        ORDER BY e.date, e.seq, l."sortOrder"
        OFFSET ${query.skip} LIMIT ${query.limit}`,
    ]);
    const contacts = await this.prisma.contact.findMany({
      where: {
        id: { in: rows.flatMap((r) => (r.contactId ? [r.contactId] : [])) },
      },
      select: contactRefSelect,
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const start = new Decimal(opening.value);
    const debit = new Decimal(sums.debit);
    const credit = new Decimal(sums.credit);
    const normal = (net: Decimal) => text(net.times(sign));
    return {
      // Its totals over the period (its accounts' included).
      account: toDto(account, { debit, credit }),
      from: query.from ?? null,
      to: query.to ?? null,
      opening: normal(start),
      debit: text(debit),
      credit: text(credit),
      closing: normal(start.plus(debit).minus(credit)),
      items: rows.map((row) => ({
        lineId: row.id,
        entryId: row.entryId,
        entryNumber: row.number,
        reference: row.reference,
        date: toCalendarDate(row.date),
        type: row.sourceType,
        typeLabel: sourceLabel(row.sourceType),
        sourceId: row.sourceId,
        memo: row.memo,
        branchCode: row.branchCode,
        contact: row.contactId ? (byId.get(row.contactId) ?? null) : null,
        debit: text(row.debit),
        credit: text(row.credit),
        balance: normal(start.plus(row.running)),
      })),
      meta: createPaginatedResult([], sums.count, query.page, query.limit).meta,
    };
  }
}

/** Every account under this one, at any depth. */
function descendants(accounts: Account[], id: string): string[] {
  const children = accounts.filter((a) => a.parentId === id).map((a) => a.id);
  return children.flatMap((child) => [child, ...descendants(accounts, child)]);
}

/** Each account's totals with those of the accounts under it. */
function rollUp(
  accounts: Account[],
  own: Map<string, Totals>,
): Map<string, Totals> {
  const totals = new Map<string, Totals>();
  const total = (id: string): Totals => {
    const known = totals.get(id);
    if (known) return known;
    const sum = own.get(id) ?? {
      debit: new Decimal(0),
      credit: new Decimal(0),
    };
    let debit = sum.debit;
    let credit = sum.credit;
    for (const child of accounts.filter((a) => a.parentId === id)) {
      const t = total(child.id);
      debit = debit.plus(t.debit);
      credit = credit.plus(t.credit);
    }
    const result = { debit, credit };
    totals.set(id, result);
    return result;
  };
  for (const account of accounts) total(account.id);
  return totals;
}

function toDto(account: Account, totals?: Totals): Plain<AccountDto> {
  const debit = totals?.debit ?? new Decimal(0);
  const credit = totals?.credit ?? new Decimal(0);
  const net = debit.minus(credit);
  return {
    id: account.id,
    code: account.code,
    name: account.name,
    type: account.type,
    systemKey: account.systemKey,
    isGroup: account.isGroup,
    parentId: account.parentId,
    paymentMethodId: account.paymentMethodId,
    directorId: account.directorId,
    isActive: account.isActive,
    needsContact: isContactAccount(account.systemKey),
    debit: text(debit),
    credit: text(credit),
    balance: text(isDebitNormal(account.type) ? net : net.negated()),
  };
}
