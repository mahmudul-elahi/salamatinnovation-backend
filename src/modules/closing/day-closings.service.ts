import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  DayClosingStatus,
  PaymentMethodType,
  Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  branchRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../accounting/dto/common.dto.js';
import {
  holdPostings,
  lockedThrough,
} from '../accounting/ledger/closed-days.js';
import { sourceLabel } from '../accounting/ledger/journal-sources.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { documentTotals } from '../dashboard/document-totals.js';
import { usableIn } from '../payment-methods/payment-methods.service.js';
import { type CashNotes, notesProblem, notesTotal } from './cash-notes.js';
import type {
  CountDto,
  DayClosingQueryDto,
  DayClosingSummaryDto,
  DayDto,
  DayTendersDto,
  SubmitDayDto,
  TenderCountsDto,
} from './dto/day-closing.dto.js';

type Db = Prisma.TransactionClient;

const include = {
  branch: { select: branchRefSelect },
  preparedBy: { select: userRefSelect },
  approvedBy: { select: userRefSelect },
  counts: { include: { paymentMethod: { select: paymentMethodRefSelect } } },
} satisfies Prisma.DayClosingInclude;

type Row = Prisma.DayClosingGetPayload<{ include: typeof include }>;

interface Balance {
  id: string;
  name: string;
  type: PaymentMethodType;
  opening: string;
  moneyIn: string;
  moneyOut: string;
  closing: string;
}

/**
 * Closing the day: staff count what each payment method holds and submit
 * it, someone with the right locks it. After that nothing dated up to that
 * day can be posted in the branch (ledger/closed-days.ts).
 */
@Injectable()
export class DayClosingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly support: AccountingSupport,
  ) {}

  async list(
    scope: BranchScope,
    query: DayClosingQueryDto,
  ): Promise<PaginatedResult<DayClosingSummaryDto>> {
    const { from, to } = AccountingSupport.period(query);
    const where: Prisma.DayClosingWhereInput = {
      ...AccountingSupport.where(this.support.branches(scope, query.branchId)),
      status: query.status,
      date: { gte: from ?? undefined, lte: to ?? undefined },
    };
    const [rows, total] = await Promise.all([
      this.prisma.dayClosing.findMany({
        where,
        include,
        orderBy: [
          { date: query.sortOrder === 'asc' ? 'asc' : 'desc' },
          { branch: { name: 'asc' } },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.dayClosing.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => ({
        ...toDto(row),
        difference: row.counts
          .reduce(
            (sum, c) =>
              c.counted
                ? sum.plus(c.counted.minus(c.expected).toString())
                : sum,
            new Decimal(0),
          )
          .toFixed(2),
      })),
      total,
      query.page,
      query.limit,
    );
  }

  /** The branch to close, and the day (not in the future). */
  async target(
    scope: BranchScope,
    branchId: string | undefined,
    day: string,
  ): Promise<{ branchId: string; date: Date }> {
    const id = branchId ?? scope.require();
    if (!scope.canAccess(id)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ||
      toCalendarDate(fromCalendarDate(day)) !== day
    ) {
      throw new BadRequestException('date must be a real date, YYYY-MM-DD.');
    }
    return { branchId: id, date: await this.support.documentDate(day) };
  }

  async day(branchId: string, date: Date): Promise<DayDto> {
    const branches = { all: false as const, ids: [branchId] };
    const [branch, row, balances, locked, flows, documents] = await Promise.all(
      [
        this.prisma.branch.findUnique({
          where: { id: branchId },
          select: branchRefSelect,
        }),
        this.prisma.dayClosing.findUnique({
          where: { branchId_date: { branchId, date } },
          include,
        }),
        balancesOn(this.prisma, branchId, date),
        lockedThrough(this.prisma, branchId),
        this.prisma.$queryRaw<
          { type: string; moneyIn: string; moneyOut: string }[]
        >`
          SELECT e."sourceType" AS type, SUM(l.debit)::text AS "moneyIn",
            SUM(l.credit)::text AS "moneyOut"
          FROM journal_lines l
          JOIN journal_entries e ON e.id = l."entryId"
          WHERE l."paymentMethodId" IS NOT NULL AND l."branchId" = ${branchId}
            AND l.date = ${date}
          GROUP BY 1 ORDER BY SUM(l.debit) DESC, 1`,
        documentTotals(this.prisma, { from: date, to: date }, branches),
      ],
    );
    if (!branch) throw new NotFoundException('Branch not found.');
    const counted = new Map(
      (row?.counts ?? []).map((c) => [c.paymentMethodId, c]),
    );
    // A method can be counted that holds nothing in the books.
    const listed = [
      ...balances,
      ...(row?.counts ?? [])
        .filter((c) => !balances.some((b) => b.id === c.paymentMethodId))
        .map(({ paymentMethod }) => ({
          ...paymentMethod,
          opening: '0',
          moneyIn: '0',
          moneyOut: '0',
          closing: '0',
        })),
    ];
    return {
      ...(row
        ? toDto(row)
        : {
            branch,
            date: toCalendarDate(date),
            status: DayClosingStatus.OPEN,
            note: null,
            preparedBy: null,
            preparedAt: null,
            approvedBy: null,
            approvedAt: null,
          }),
      lockedThrough: locked && toCalendarDate(locked),
      isLocked: locked !== null && date <= locked,
      changedSinceCount: row !== null && changed(row, balances),
      methods: listed.map((method) => {
        const count = counted.get(method.id)?.counted ?? null;
        return {
          paymentMethod: {
            id: method.id,
            name: method.name,
            type: method.type,
          },
          opening: moneyText(method.opening)!,
          moneyIn: moneyText(method.moneyIn)!,
          moneyOut: moneyText(method.moneyOut)!,
          expected: moneyText(method.closing)!,
          counted: moneyText(count),
          difference: count && moneyText(count.minus(method.closing)),
        };
      }),
      tenders: tendersOf(listed, counted),
      cashNotes: (row?.cashNotes as CashNotes | null | undefined) ?? null,
      flows: flows.map((flow) => ({
        type: flow.type,
        label: sourceLabel(flow.type),
        moneyIn: moneyText(flow.moneyIn)!,
        moneyOut: moneyText(flow.moneyOut)!,
      })),
      documents,
    };
  }

  /** Saves the count, replacing an earlier one. */
  async submit(
    user: AuthenticatedUser,
    branchId: string,
    date: Date,
    dto: SubmitDayDto,
  ): Promise<DayDto> {
    const sent = [
      ...(dto.counts ?? []),
      ...(await this.tenderCounts(branchId, date, dto.tenders)),
    ];
    const counts = new Map(
      sent.map((c) => [c.paymentMethodId, new Decimal(c.counted)]),
    );
    if (counts.size !== sent.length) {
      throw new BadRequestException('counts: a payment method is sent twice.');
    }
    const methods = await this.prisma.paymentMethod.findMany({
      // One taken away from the branch can still hold its money.
      where: {
        id: { in: [...counts.keys()] },
        OR: [usableIn(branchId), { journalLines: { some: { branchId } } }],
      },
      select: { id: true, type: true },
    });
    if (methods.length !== counts.size) {
      throw new BadRequestException(
        'counts: a payment method is not used in this branch.',
      );
    }
    if (dto.cashNotes) {
      const problem = notesProblem(dto.cashNotes);
      if (problem) throw new BadRequestException(problem);
      const cash = methods
        .filter((m) => m.type === PaymentMethodType.CASH)
        .reduce((sum, m) => sum.plus(counts.get(m.id)!), new Decimal(0));
      const notes = notesTotal(dto.cashNotes);
      if (!notes.eq(cash)) {
        throw new BadRequestException(
          `The notes add up to ${notes.toFixed(2)}, the cash counted to ${cash.toFixed(2)}.`,
        );
      }
    }

    await this.prisma.$transaction(async (tx) => {
      await holdPostings(tx, branchId);
      await this.assertOpen(tx, branchId, date);
      const balances = await balancesOn(tx, branchId, date);
      const missing = balances.filter(
        (b) => b.type === PaymentMethodType.CASH && !counts.has(b.id),
      );
      if (missing.length > 0) {
        throw new BadRequestException(
          `counts: ${missing.map((b) => b.name).join(', ')} must be counted.`,
        );
      }
      const expected = new Map(balances.map((b) => [b.id, b.closing]));
      const before = await this.find(tx, branchId, date);
      const data = {
        status: DayClosingStatus.SUBMITTED,
        cashNotes: dto.cashNotes ?? Prisma.DbNull,
        note: dto.note ?? null,
        preparedById: user.id,
        preparedAt: new Date(),
        counts: {
          create: [...new Set([...expected.keys(), ...counts.keys()])].map(
            (id) => ({
              paymentMethodId: id,
              expected: expected.get(id) ?? '0',
              counted: counts.get(id)?.toFixed(4) ?? null,
            }),
          ),
        },
      };
      if (before) {
        await tx.dayClosingCount.deleteMany({
          where: { closingId: before.id },
        });
      }
      const saved = await tx.dayClosing.upsert({
        where: { branchId_date: { branchId, date } },
        create: { ...data, branchId, date },
        update: data,
        include,
      });
      await this.record(tx, before, saved);
    });
    return this.day(branchId, date);
  }

  /**
   * Tender amounts as counts: each goes to the branch's only method of that
   * type that day (those `day()` lists).
   */
  private async tenderCounts(
    branchId: string,
    date: Date,
    tenders: TenderCountsDto | undefined,
  ): Promise<CountDto[]> {
    const wanted = TENDERS.filter(([key]) => tenders?.[key] !== undefined);
    if (!tenders || wanted.length === 0) return [];
    const balances = await balancesOn(this.prisma, branchId, date);
    return Promise.all(
      wanted.map(async ([key, type]) => {
        let methods: { id: string }[] = balances.filter((b) => b.type === type);
        if (methods.length === 0) {
          // Nothing moved through it yet: any usable method of that type.
          methods = await this.prisma.paymentMethod.findMany({
            where: { type, isActive: true, ...usableIn(branchId) },
            select: { id: true, name: true },
            take: 2,
          });
        }
        if (methods.length !== 1) {
          throw new BadRequestException(
            `tenders.${key}: the branch has ${methods.length === 0 ? 'no' : 'more than one'} ${type} payment method; send counts per method instead.`,
          );
        }
        return { paymentMethodId: methods[0]!.id, counted: tenders[key]! };
      }),
    );
  }

  async lock(
    user: AuthenticatedUser,
    branchId: string,
    date: Date,
  ): Promise<DayDto> {
    await this.prisma.$transaction(async (tx) => {
      await holdPostings(tx, branchId);
      await this.assertOpen(tx, branchId, date);
      const before = await this.find(tx, branchId, date);
      if (before?.status !== DayClosingStatus.SUBMITTED) {
        throw new ConflictException('The day has not been submitted yet.');
      }
      if (changed(before, await balancesOn(tx, branchId, date))) {
        throw new ConflictException(
          'Money moved after this day was counted. Count and submit it again.',
        );
      }
      await this.update(tx, before, {
        status: DayClosingStatus.LOCKED,
        approvedById: user.id,
        approvedAt: new Date(),
      });
    });
    return this.day(branchId, date);
  }

  /** The last locked day only: a later one rests on its balances. */
  async reopen(branchId: string, date: Date): Promise<DayDto> {
    await this.prisma.$transaction(async (tx) => {
      await holdPostings(tx, branchId);
      const before = await this.find(tx, branchId, date);
      if (before?.status !== DayClosingStatus.LOCKED) {
        throw new ConflictException('The day is not locked.');
      }
      const last = await lockedThrough(tx, branchId);
      if (last && last > date) {
        throw new ConflictException(
          `${toCalendarDate(last)} is locked too; reopen the later days first.`,
        );
      }
      await this.update(tx, before, {
        status: DayClosingStatus.OPEN,
        approvedById: null,
        approvedAt: null,
      });
    });
    return this.day(branchId, date);
  }

  private async assertOpen(
    tx: Db,
    branchId: string,
    date: Date,
  ): Promise<void> {
    const locked = await lockedThrough(tx, branchId);
    if (locked && date <= locked) {
      throw new ConflictException(
        `The branch is already closed up to ${toCalendarDate(locked)}.`,
      );
    }
  }

  private find(tx: Db, branchId: string, date: Date): Promise<Row | null> {
    return tx.dayClosing.findUnique({
      where: { branchId_date: { branchId, date } },
      include,
    });
  }

  private async update(
    tx: Db,
    before: Row,
    data: Prisma.DayClosingUncheckedUpdateInput,
  ): Promise<void> {
    const saved = await tx.dayClosing.update({
      where: { id: before.id },
      data,
      include,
    });
    await this.record(tx, before, saved);
  }

  private record(tx: Db, before: Row | null, after: Row): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.DayClosing,
        entityId: after.id,
        entityLabel: `${toCalendarDate(after.date)} ${after.branch.code}`,
        action: before ? AuditAction.UPDATED : AuditAction.CREATED,
        ...(before && { before: snapshot(before) }),
        after: snapshot(after),
      },
      tx,
    );
  }
}

/** Every payment method that holds money in the branch that evening, or moved some that day. */
function balancesOn(db: Db, branchId: string, date: Date): Promise<Balance[]> {
  return db.$queryRaw<Balance[]>`
    SELECT m.id, m.name, m.type::text AS type,
      COALESCE(SUM(l.debit - l.credit) FILTER (WHERE l.date < ${date}), 0)::text AS opening,
      COALESCE(SUM(l.debit) FILTER (WHERE l.date = ${date}), 0)::text AS "moneyIn",
      COALESCE(SUM(l.credit) FILTER (WHERE l.date = ${date}), 0)::text AS "moneyOut",
      SUM(l.debit - l.credit)::text AS closing
    FROM journal_lines l
    JOIN payment_methods m ON m.id = l."paymentMethodId"
    WHERE l."branchId" = ${branchId} AND l.date <= ${date}
    GROUP BY m.id
    HAVING SUM(l.debit - l.credit) <> 0 OR MAX(l.date) = ${date}
    ORDER BY (m.type = 'CASH') DESC, m.name`;
}

/** The books no longer say what they did when the day was counted. */
function changed(row: Row, balances: Balance[]): boolean {
  const now = new Map(balances.map((b) => [b.id, b.closing]));
  const then = new Map(
    row.counts.map((c) => [c.paymentMethodId, c.expected.toString()]),
  );
  return [...new Set([...now.keys(), ...then.keys()])].some(
    (id) => !new Decimal(now.get(id) ?? 0).eq(then.get(id) ?? 0),
  );
}

const toDto = (row: Row) => ({
  branch: row.branch,
  date: toCalendarDate(row.date),
  status: row.status,
  note: row.note,
  preparedBy: row.preparedBy,
  preparedAt: row.preparedAt,
  approvedBy: row.approvedBy,
  approvedAt: row.approvedAt,
});

const snapshot = (row: Row): AuditSnapshot => ({
  status: row.status,
  note: row.note,
  counts: row.counts
    .map(
      (c) =>
        `${c.paymentMethod.name}: ${moneyText(c.counted) ?? 'not counted'} (expected ${moneyText(c.expected)})`,
    )
    .sort(),
});

/** The tenders a closing screen counts, and the method type of each. */
const TENDERS = [
  ['cash', PaymentMethodType.CASH],
  ['bkash', PaymentMethodType.MOBILE_WALLET],
  ['pos', PaymentMethodType.CARD],
] as const;

/** The listed methods added up per tender. */
function tendersOf(
  listed: { id: string; type: string; closing: string }[],
  counted: Map<string, { counted: Prisma.Decimal | null }>,
): DayTendersDto {
  const entries = TENDERS.map(([key, type]) => {
    const methods = listed.filter((m) => m.type === type);
    let expected = new Decimal(0);
    let count: Decimal | null = null;
    let countedExpected = new Decimal(0);
    for (const method of methods) {
      expected = expected.plus(method.closing);
      const value = counted.get(method.id)?.counted;
      if (value !== null && value !== undefined) {
        count = (count ?? new Decimal(0)).plus(value.toString());
        countedExpected = countedExpected.plus(method.closing);
      }
    }
    return [
      key,
      {
        methodCount: methods.length,
        expected: moneyText(expected)!,
        counted: moneyText(count),
        difference: count && moneyText(count.minus(countedExpected)),
      },
    ] as const;
  });
  return Object.fromEntries(entries) as unknown as DayTendersDto;
}
