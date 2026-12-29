import { Injectable, NotFoundException } from '@nestjs/common';
import {
  PaymentDirection,
  Prisma,
  type PaymentMethodType,
  SystemAccount,
} from '@prisma/client';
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
import {
  type ContactRefDto,
  contactRefSelect,
  type PeriodQueryDto,
} from '../dto/common.dto.js';
import type {
  ContactBalancesDto,
  ContactLedgerDto,
  DueListDto,
  DueListQueryDto,
  DueRowDto,
  LedgerContactListDto,
  LedgerListQueryDto,
  LedgerRowDto,
  TransactionListDto,
  TransactionListQueryDto,
} from '../dto/ledger.dto.js';
import { systemAccountId } from '../ledger/chart.js';
import { sourceLabel } from '../ledger/journal-sources.js';
import { CONTACT_ACCOUNTS } from '../ledger/posting-rules.js';
import { AccountingSupport, type BranchFilter } from './accounting-support.js';

const and = (parts: Prisma.Sql[]): Prisma.Sql =>
  parts.length ? Prisma.join(parts, ' AND ') : Prisma.sql`TRUE`;

const text = (value: string | null | undefined): string =>
  moneyText(value ?? '0')!;

/** What a ledger needs to find a contact's lines. */
export interface LedgerFilter {
  contactId: string;
  branches: BranchFilter;
  from: Date | null;
  to: Date | null;
}

export interface LedgerPage {
  opening: Decimal;
  debit: Decimal;
  credit: Decimal;
  count: number;
  rows: Plain<LedgerRowDto>[];
}

interface LedgerSql {
  entryId: string;
  number: string;
  reference: string | null;
  date: Date;
  sourceType: string;
  sourceId: string | null;
  memo: string | null;
  branchCode: string;
  net: string;
  running: string;
}

interface DueSql {
  contactId: string;
  due: string;
  advance: string;
  b0: string;
  b1: string;
  b2: string;
  b3: string;
}

/** The sides of what is owed: receivables (they owe us) or payables. */
type DueSide = 'RECEIVABLE' | 'PAYABLE';

const DUE_SIDES: Record<
  DueSide,
  { account: SystemAccount; advance: SystemAccount; grows: 'debit' | 'credit' }
> = {
  RECEIVABLE: {
    account: SystemAccount.RECEIVABLES,
    advance: SystemAccount.CUSTOMER_ADVANCES,
    grows: 'debit',
  },
  PAYABLE: {
    account: SystemAccount.PAYABLES,
    advance: SystemAccount.SUPPLIER_ADVANCES,
    grows: 'credit',
  },
};

/**
 * Laravel's ledger screens, read from the journal: a contact's ledger with
 * opening and running balance (pos/ledgers, customer- and
 * supplier-ledger-reports), who owes us and whom we owe with ageing
 * (receivables, payables), and money through the payment methods
 * (pos/transactions).
 */
@Injectable()
export class LedgersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly support: AccountingSupport,
  ) {}

  async contactLedger(
    scope: BranchScope,
    contactId: string,
    query: PeriodQueryDto,
  ): Promise<ContactLedgerDto> {
    const contact = await this.contactRef(contactId);
    const { from, to } = AccountingSupport.period(query);
    const filter: LedgerFilter = {
      contactId,
      branches: this.support.branches(scope, query.branchId),
      from,
      to,
    };
    const [page, balances] = await Promise.all([
      this.ledgerPage(filter, { skip: query.skip, take: query.limit }),
      this.balances(filter),
    ]);
    return {
      contact,
      from: query.from ?? null,
      to: query.to ?? null,
      opening: text(page.opening.toString()),
      totals: {
        debit: text(page.debit.toString()),
        credit: text(page.credit.toString()),
      },
      closing: text(
        page.opening.plus(page.debit).minus(page.credit).toString(),
      ),
      balances,
      items: page.rows,
      meta: createPaginatedResult([], page.count, query.page, query.limit).meta,
    };
  }

  /** The contact (deleted ones too: their ledger stays), or 404. */
  async contactRef(contactId: string): Promise<ContactRefDto> {
    const contact = await this.prisma.contact.findUnique({
      where: { id: contactId },
      select: contactRefSelect,
    });
    if (!contact) throw new NotFoundException('Contact not found.');
    return contact;
  }

  /**
   * Ledger rows: each entry that changed the contact's balance, netted
   * (a payment that also used an advance is one row), oldest first, with
   * the running balance. `page` null gives every row (downloads).
   */
  async ledgerPage(
    filter: LedgerFilter,
    page: { skip: number; take: number } | null,
  ): Promise<LedgerPage> {
    const accounts = await this.contactAccountIds();
    const base = [
      Prisma.sql`l."contactId" = ${filter.contactId}`,
      Prisma.sql`l."accountId" IN (${Prisma.join(accounts)})`,
      AccountingSupport.sql(filter.branches, 'l'),
    ];
    const inPeriod = and([
      ...base,
      ...(filter.from ? [Prisma.sql`l.date >= ${filter.from}`] : []),
      ...(filter.to ? [Prisma.sql`l.date <= ${filter.to}`] : []),
    ]);
    const perEntry = Prisma.sql`
      SELECT l."entryId", SUM(l.debit - l.credit) AS net
      FROM journal_lines l
      WHERE ${inPeriod}
      GROUP BY l."entryId"
      HAVING SUM(l.debit - l.credit) <> 0`;
    const [[opening], [totals], rows] = await Promise.all([
      filter.from
        ? this.prisma.$queryRaw<{ value: string }[]>`
            SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS value
            FROM journal_lines l
            WHERE ${and([...base, Prisma.sql`l.date < ${filter.from}`])}`
        : Promise.resolve([{ value: '0' }]),
      this.prisma.$queryRaw<{ count: number; debit: string; credit: string }[]>`
        WITH per_entry AS (${perEntry})
        SELECT COUNT(*)::int AS count,
               COALESCE(SUM(GREATEST(net, 0)), 0)::text AS debit,
               COALESCE(SUM(GREATEST(-net, 0)), 0)::text AS credit
        FROM per_entry`,
      this.prisma.$queryRaw<LedgerSql[]>`
        WITH per_entry AS (${perEntry})
        SELECT p."entryId", e.number, e.reference, e.date, e."sourceType",
               e."sourceId", e.memo, b.code AS "branchCode", p.net::text AS net,
               (SUM(p.net) OVER (ORDER BY e.date, e.seq))::text AS running
        FROM per_entry p
        JOIN journal_entries e ON e.id = p."entryId"
        JOIN branches b ON b.id = e."branchId"
        ORDER BY e.date, e.seq
        ${page ? Prisma.sql`OFFSET ${page.skip} LIMIT ${page.take}` : Prisma.empty}`,
    ]);
    const start = new Decimal(opening.value);
    return {
      opening: start,
      debit: new Decimal(totals.debit),
      credit: new Decimal(totals.credit),
      count: totals.count,
      rows: rows.map((row) => {
        const net = new Decimal(row.net);
        return {
          entryId: row.entryId,
          entryNumber: row.number,
          reference: row.reference,
          date: toCalendarDate(row.date),
          type: row.sourceType,
          typeLabel: sourceLabel(row.sourceType),
          sourceId: row.sourceId,
          memo: row.memo,
          branchCode: row.branchCode,
          debit: text(Decimal.max(net, 0).toString()),
          credit: text(Decimal.max(net.negated(), 0).toString()),
          balance: text(start.plus(row.running).toString()),
        };
      }),
    };
  }

  /** The contact's balance on each contact account at the end of `to`. */
  async balances(filter: LedgerFilter): Promise<ContactBalancesDto> {
    const rows = await this.prisma.$queryRaw<
      { key: SystemAccount; net: string }[]
    >`
      SELECT a."systemKey" AS key, SUM(l.debit - l.credit)::text AS net
      FROM journal_lines l
      JOIN accounts a ON a.id = l."accountId"
      WHERE ${and([
        Prisma.sql`l."contactId" = ${filter.contactId}`,
        Prisma.sql`a."systemKey"::text IN (${Prisma.join([...CONTACT_ACCOUNTS])})`,
        AccountingSupport.sql(filter.branches, 'l'),
        ...(filter.to ? [Prisma.sql`l.date <= ${filter.to}`] : []),
      ])}
      GROUP BY a."systemKey"`;
    const net = (key: SystemAccount) =>
      new Decimal(rows.find((r) => r.key === key)?.net ?? 0);
    const total = rows.reduce((s, r) => s.plus(r.net), new Decimal(0));
    return {
      receivable: text(net(SystemAccount.RECEIVABLES).toString()),
      customerAdvance: text(
        net(SystemAccount.CUSTOMER_ADVANCES).negated().toString(),
      ),
      payable: text(net(SystemAccount.PAYABLES).negated().toString()),
      supplierAdvance: text(net(SystemAccount.SUPPLIER_ADVANCES).toString()),
      balance: text(total.toString()),
    };
  }

  /** Contacts with their balance (Laravel pos/ledgers). */
  async contacts(
    scope: BranchScope,
    query: LedgerListQueryDto,
  ): Promise<LedgerContactListDto> {
    const branches = this.support.branches(scope, query.branchId);
    const accounts = await this.contactAccountIds();
    const search = query.search?.trim();
    const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const where = and([
      Prisma.sql`c."deletedAt" IS NULL`,
      ...(like
        ? [
            Prisma.sql`(c.name ILIKE ${like} OR c."businessName" ILIKE ${like} OR c.phone LIKE ${like})`,
          ]
        : []),
      ...(query.role === 'customer' ? [Prisma.sql`c."isCustomer"`] : []),
      ...(query.role === 'supplier'
        ? [Prisma.sql`(c."isSupplier" OR c."isUsedSeller")`]
        : []),
      ...(query.balanceSide === 'debit'
        ? [Prisma.sql`COALESCE(b.debit - b.credit, 0) > 0`]
        : []),
      ...(query.balanceSide === 'credit'
        ? [Prisma.sql`COALESCE(b.debit - b.credit, 0) < 0`]
        : []),
    ]);
    const listed = Prisma.sql`
      WITH per_entry AS (
        SELECT l."contactId", l."entryId", SUM(l.debit - l.credit) AS net
        FROM journal_lines l
        WHERE l."accountId" IN (${Prisma.join(accounts)})
          AND ${AccountingSupport.sql(branches, 'l')}
        GROUP BY l."contactId", l."entryId"
      ), b AS (
        SELECT "contactId", SUM(GREATEST(net, 0)) AS debit,
               SUM(GREATEST(-net, 0)) AS credit
        FROM per_entry GROUP BY "contactId"
      ), listed AS (
        SELECT c.id, c.name, c."businessName", c.phone, c.email,
               c."creditLimit", c."isCustomer", c."isSupplier",
               c."isUsedSeller", c."createdAt",
               COALESCE(b.debit, 0) AS debit, COALESCE(b.credit, 0) AS credit
        FROM contacts c
        LEFT JOIN b ON b."contactId" = c.id
        WHERE ${where}
      )`;
    const [[totals], rows] = await Promise.all([
      this.prisma.$queryRaw<{ count: number; debit: string; credit: string }[]>`
        ${listed}
        SELECT COUNT(*)::int AS count, COALESCE(SUM(debit), 0)::text AS debit,
               COALESCE(SUM(credit), 0)::text AS credit
        FROM listed`,
      this.prisma.$queryRaw<
        {
          id: string;
          name: string;
          businessName: string | null;
          phone: string;
          email: string | null;
          creditLimit: string | null;
          isCustomer: boolean;
          isSupplier: boolean;
          isUsedSeller: boolean;
          debit: string;
          credit: string;
        }[]
      >`
        ${listed}
        SELECT id, name, "businessName", phone, email,
               "creditLimit"::text AS "creditLimit", "isCustomer",
               "isSupplier", "isUsedSeller", debit::text, credit::text
        FROM listed
        ORDER BY "createdAt" DESC, id
        OFFSET ${query.skip} LIMIT ${query.limit}`,
    ]);
    return {
      items: rows.map((row) => ({
        id: row.id,
        name: row.name,
        businessName: row.businessName,
        phone: row.phone,
        email: row.email,
        creditLimit: row.creditLimit === null ? null : text(row.creditLimit),
        roles: {
          customer: row.isCustomer,
          supplier: row.isSupplier,
          usedSeller: row.isUsedSeller,
        },
        debit: text(row.debit),
        credit: text(row.credit),
        balance: text(new Decimal(row.debit).minus(row.credit).toString()),
      })),
      meta: createPaginatedResult([], totals.count, query.page, query.limit)
        .meta,
      totals: { debit: text(totals.debit), credit: text(totals.credit) },
    };
  }

  /**
   * Who owes us (RECEIVABLE) or whom we owe (PAYABLE), largest first, with
   * the unused advance on the other side and the ageing of what is owed:
   * payments clear the oldest first, so what is still owed is the newest
   * part, aged from the day each part was added.
   */
  async dues(
    scope: BranchScope,
    side: DueSide,
    query: DueListQueryDto,
  ): Promise<DueListDto> {
    const branches = this.support.branches(scope, query.branchId);
    const asOf = query.asOf
      ? fromCalendarDate(query.asOf)
      : await this.support.today();
    const rule = DUE_SIDES[side];
    const [account, advanceAccount] = await Promise.all([
      systemAccountId(this.prisma, rule.account),
      systemAccountId(this.prisma, rule.advance),
    ]);
    const grows = Prisma.raw(`x.${rule.grows}`);
    const owed =
      rule.grows === 'debit'
        ? Prisma.sql`l.debit - l.credit`
        : Prisma.sql`l.credit - l.debit`;
    const held =
      rule.grows === 'debit'
        ? Prisma.sql`l.credit - l.debit`
        : Prisma.sql`l.debit - l.credit`;
    const search = query.search?.trim();
    const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    const inScope = and([
      AccountingSupport.sql(branches, 'l'),
      Prisma.sql`l.date <= ${asOf}`,
      Prisma.sql`l."contactId" IS NOT NULL`,
    ]);
    const result = Prisma.sql`
      WITH owed AS (
        SELECT l."contactId", SUM(${owed}) AS due
        FROM journal_lines l
        WHERE l."accountId" = ${account} AND ${inScope}
        GROUP BY l."contactId"
        HAVING SUM(${owed}) > 0
      ), adv AS (
        SELECT l."contactId", SUM(${held}) AS advance
        FROM journal_lines l
        WHERE l."accountId" = ${advanceAccount} AND ${inScope}
        GROUP BY l."contactId"
      ), added AS (
        SELECT x."contactId", x.date, ${grows} AS amount,
               SUM(${grows}) OVER (
                 PARTITION BY x."contactId"
                 ORDER BY x.date DESC, e.seq DESC, x."sortOrder" DESC
               ) AS newer
        FROM journal_lines x
        JOIN journal_entries e ON e.id = x."entryId"
        JOIN owed o ON o."contactId" = x."contactId"
        WHERE x."accountId" = ${account} AND ${grows} > 0
          AND ${AccountingSupport.sql(branches, 'x')} AND x.date <= ${asOf}
      ), aged AS (
        SELECT a."contactId", (${asOf}::date - a.date) AS age,
               LEAST(a.amount, GREATEST(0, o.due - (a.newer - a.amount))) AS part
        FROM added a JOIN owed o ON o."contactId" = a."contactId"
      ), buckets AS (
        SELECT "contactId",
               COALESCE(SUM(part) FILTER (WHERE age <= 30), 0) AS b0,
               COALESCE(SUM(part) FILTER (WHERE age BETWEEN 31 AND 60), 0) AS b1,
               COALESCE(SUM(part) FILTER (WHERE age BETWEEN 61 AND 90), 0) AS b2,
               COALESCE(SUM(part) FILTER (WHERE age > 90), 0) AS b3
        FROM aged GROUP BY "contactId"
      ), result AS (
        SELECT o."contactId", o.due, GREATEST(COALESCE(adv.advance, 0), 0) AS advance,
               COALESCE(k.b0, 0) AS b0, COALESCE(k.b1, 0) AS b1,
               COALESCE(k.b2, 0) AS b2, COALESCE(k.b3, 0) AS b3,
               c.name
        FROM owed o
        JOIN contacts c ON c.id = o."contactId"
        LEFT JOIN adv ON adv."contactId" = o."contactId"
        LEFT JOIN buckets k ON k."contactId" = o."contactId"
        ${
          like
            ? Prisma.sql`WHERE (c.name ILIKE ${like} OR c."businessName" ILIKE ${like} OR c.phone LIKE ${like})`
            : Prisma.empty
        }
      )`;
    const [[totals], rows] = await Promise.all([
      this.prisma.$queryRaw<(Omit<DueSql, 'contactId'> & { count: number })[]>`
        ${result}
        SELECT COUNT(*)::int AS count,
               COALESCE(SUM(due), 0)::text AS due,
               COALESCE(SUM(advance), 0)::text AS advance,
               COALESCE(SUM(b0), 0)::text AS b0, COALESCE(SUM(b1), 0)::text AS b1,
               COALESCE(SUM(b2), 0)::text AS b2, COALESCE(SUM(b3), 0)::text AS b3
        FROM result`,
      this.prisma.$queryRaw<DueSql[]>`
        ${result}
        SELECT "contactId", due::text, advance::text, b0::text, b1::text,
               b2::text, b3::text
        FROM result
        ORDER BY due DESC, name, "contactId"
        OFFSET ${query.skip} LIMIT ${query.limit}`,
    ]);
    const contacts = await this.prisma.contact.findMany({
      where: { id: { in: rows.map((r) => r.contactId) } },
      select: contactRefSelect,
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const ageing = (row: Omit<DueSql, 'contactId'>) => ({
      days0to30: text(row.b0),
      days31to60: text(row.b1),
      days61to90: text(row.b2),
      over90: text(row.b3),
    });
    const items: DueRowDto[] = rows.map((row) => ({
      contact: byId.get(row.contactId)!,
      due: text(row.due),
      advance: text(row.advance),
      net: text(new Decimal(row.due).minus(row.advance).toString()),
      ageing: ageing(row),
    }));
    return {
      asOf: toCalendarDate(asOf),
      items,
      meta: createPaginatedResult([], totals.count, query.page, query.limit)
        .meta,
      totals: {
        due: text(totals.due),
        advance: text(totals.advance),
        net: text(new Decimal(totals.due).minus(totals.advance).toString()),
        ageing: ageing(totals),
      },
    };
  }

  /**
   * Money in and out through the payment methods (Laravel
   * pos/transactions), with the running balance of the methods listed.
   */
  async transactions(
    scope: BranchScope,
    query: TransactionListQueryDto,
  ): Promise<TransactionListDto> {
    const branches = this.support.branches(scope, query.branchId);
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const like = search ? `%${search.replace(/[\\%_]/g, '\\$&')}%` : null;
    // A running balance only means something over every movement.
    const partial = Boolean(
      query.direction || query.type || query.contactId || like,
    );
    const base = [
      Prisma.sql`l."paymentMethodId" IS NOT NULL`,
      AccountingSupport.sql(branches, 'l'),
      ...(query.paymentMethodId
        ? [Prisma.sql`l."paymentMethodId" = ${query.paymentMethodId}`]
        : []),
    ];
    const where = and([
      ...base,
      ...(from ? [Prisma.sql`l.date >= ${from}`] : []),
      ...(to ? [Prisma.sql`l.date <= ${to}`] : []),
      ...(query.direction === PaymentDirection.IN
        ? [Prisma.sql`l.debit > 0`]
        : []),
      ...(query.direction === PaymentDirection.OUT
        ? [Prisma.sql`l.credit > 0`]
        : []),
      ...(query.type ? [Prisma.sql`e."sourceType" = ${query.type}`] : []),
      ...(query.contactId
        ? [
            Prisma.sql`EXISTS (SELECT 1 FROM journal_lines k WHERE k."entryId" = l."entryId" AND k."contactId" = ${query.contactId})`,
          ]
        : []),
      ...(like
        ? [
            Prisma.sql`(e.number ILIKE ${like} OR e.reference ILIKE ${like} OR e.memo ILIKE ${like})`,
          ]
        : []),
    ]);
    const order = query.sortOrder === 'asc' ? 'ASC' : 'DESC';
    const [[opening], [totals], rows] = await Promise.all([
      from && !partial
        ? this.prisma.$queryRaw<{ value: string }[]>`
            SELECT COALESCE(SUM(l.debit - l.credit), 0)::text AS value
            FROM journal_lines l
            WHERE ${and([...base, Prisma.sql`l.date < ${from}`])}`
        : Promise.resolve([{ value: '0' }]),
      this.prisma.$queryRaw<{ count: number; debit: string; credit: string }[]>`
        SELECT COUNT(*)::int AS count,
               COALESCE(SUM(l.debit), 0)::text AS debit,
               COALESCE(SUM(l.credit), 0)::text AS credit
        FROM journal_lines l
        JOIN journal_entries e ON e.id = l."entryId"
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
          branchId: string;
          branchCode: string;
          branchName: string;
          paymentMethodId: string;
          methodName: string;
          methodType: PaymentMethodType;
          contactId: string | null;
          debit: string;
          credit: string;
          running: string;
        }[]
      >`
        SELECT * FROM (
          SELECT l.id, l."entryId", e.number, e.reference, e.date,
                 e."sourceType", e."sourceId",
                 COALESCE(l.description, e.memo) AS memo, l."branchId",
                 b.code AS "branchCode", b.name AS "branchName",
                 l."paymentMethodId", m.name AS "methodName",
                 m.type AS "methodType",
                 (SELECT k."contactId" FROM journal_lines k
                   WHERE k."entryId" = l."entryId" AND k."contactId" IS NOT NULL
                   ORDER BY k."sortOrder" LIMIT 1) AS "contactId",
                 l.debit::text, l.credit::text,
                 (SUM(l.debit - l.credit) OVER (
                   ORDER BY e.date, e.seq, l."sortOrder"))::text AS running,
                 e.seq, l."sortOrder"
          FROM journal_lines l
          JOIN journal_entries e ON e.id = l."entryId"
          JOIN branches b ON b.id = l."branchId"
          JOIN payment_methods m ON m.id = l."paymentMethodId"
          WHERE ${where}
        ) t
        ORDER BY t.date ${Prisma.raw(order)}, t.seq ${Prisma.raw(order)},
                 t."sortOrder" ${Prisma.raw(order)}
        OFFSET ${query.skip} LIMIT ${query.limit}`,
    ]);
    const contactIds = [
      ...new Set(rows.flatMap((r) => (r.contactId ? [r.contactId] : []))),
    ];
    const contacts = await this.prisma.contact.findMany({
      where: { id: { in: contactIds } },
      select: contactRefSelect,
    });
    const byId = new Map(contacts.map((c) => [c.id, c]));
    const start = new Decimal(opening.value);
    const debit = new Decimal(totals.debit);
    const credit = new Decimal(totals.credit);
    return {
      opening: partial ? null : text(start.toString()),
      totals: { moneyIn: text(totals.debit), moneyOut: text(totals.credit) },
      closing: partial
        ? null
        : text(start.plus(debit).minus(credit).toString()),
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
        branch: {
          id: row.branchId,
          code: row.branchCode,
          name: row.branchName,
        },
        paymentMethod: {
          id: row.paymentMethodId,
          name: row.methodName,
          type: row.methodType,
        },
        contact: row.contactId ? (byId.get(row.contactId) ?? null) : null,
        moneyIn: text(row.debit),
        moneyOut: text(row.credit),
        balance: partial ? null : text(start.plus(row.running).toString()),
      })),
      meta: createPaginatedResult([], totals.count, query.page, query.limit)
        .meta,
    };
  }

  /** Receivables, customer advances, payables and supplier advances. */
  private async contactAccountIds(): Promise<string[]> {
    return Promise.all(
      CONTACT_ACCOUNTS.map((key) => systemAccountId(this.prisma, key)),
    );
  }
}
