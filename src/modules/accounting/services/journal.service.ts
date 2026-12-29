import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import type {
  CreateJournalDto,
  JournalEntryDetailDto,
  JournalEntryDto,
  JournalListQueryDto,
  ReverseJournalDto,
} from '../dto/account.dto.js';
import {
  branchRefSelect,
  contactRefSelect,
  paymentMethodRefSelect,
  userRefSelect,
} from '../dto/common.dto.js';
import { JournalSource, sourceLabel } from '../ledger/journal-sources.js';
import { usableIn } from '../../payment-methods/payment-methods.service.js';
import {
  credit,
  debit,
  type DraftLine,
  isContactAccount,
} from '../ledger/posting-rules.js';
import { PostingService } from '../ledger/posting.service.js';
import { AccountingSupport } from './accounting-support.js';
import { lockContact } from './contact-accounts.js';

type Tx = Prisma.TransactionClient;

const listInclude = {
  branch: { select: branchRefSelect },
  createdBy: { select: userRefSelect },
  reversalOf: { select: { id: true, number: true } },
  reversedBy: { select: { id: true, number: true } },
  lines: { select: { debit: true } },
} satisfies Prisma.JournalEntryInclude;

const detailInclude = {
  ...listInclude,
  lines: {
    orderBy: { sortOrder: 'asc' },
    include: {
      account: { select: { id: true, code: true, name: true, type: true } },
      contact: { select: contactRefSelect },
      paymentMethod: { select: paymentMethodRefSelect },
    },
  },
} satisfies Prisma.JournalEntryInclude;

type ListRow = Prisma.JournalEntryGetPayload<{ include: typeof listInclude }>;
type DetailRow = Prisma.JournalEntryGetPayload<{
  include: typeof detailInclude;
}>;

/**
 * Every journal entry, and manual ones (⭐ new): opening dues and balances,
 * corrections, bank charges. A manual entry is undone by reversing it;
 * entries that come from payments are undone by voiding the payment.
 */
@Injectable()
export class JournalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly posting: PostingService,
    private readonly support: AccountingSupport,
  ) {}

  async list(
    scope: BranchScope,
    query: JournalListQueryDto,
  ): Promise<PaginatedResult<JournalEntryDto>> {
    const branches = this.support.branches(scope, query.branchId);
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.JournalEntryWhereInput = {
      ...AccountingSupport.where(branches),
      sourceType: query.type,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      ...((query.accountId || query.contactId) && {
        lines: {
          some: { accountId: query.accountId, contactId: query.contactId },
        },
      }),
      ...(search && {
        OR: [
          { number: contains(search) },
          { reference: contains(search) },
          { memo: contains(search) },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.journalEntry.findMany({
        where,
        include: listInclude,
        orderBy: [{ date: order }, { seq: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.journalEntry.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(
    scope: BranchScope,
    id: string,
  ): Promise<JournalEntryDetailDto> {
    return toDetail(await this.load(scope, id));
  }

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateJournalDto,
  ): Promise<JournalEntryDetailDto> {
    const branchId = scope.require();
    const date = await this.support.documentDate(dto.date);
    const lines = await this.lines(dto);
    const method = dto.paymentMethodId
      ? await this.method(dto.paymentMethodId, branchId)
      : null;
    const id = await this.prisma.$transaction(async (tx) => {
      if (method) lines.push(await this.moneyLine(tx, method, lines));
      await this.lockContacts(tx, lines, branchId);
      const entry = await this.posting.post(tx, {
        branchId,
        date,
        sourceType: JournalSource.Manual,
        reference: dto.reference,
        memo: dto.memo,
        userId: user.id,
        lines,
      });
      const saved = await tx.journalEntry.findUniqueOrThrow({
        where: { id: entry.id },
        include: detailInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.JournalEntry,
          entityId: saved.id,
          entityLabel: saved.number,
          action: AuditAction.CREATED,
          after: snapshot(saved),
        },
        tx,
      );
      return saved.id;
    });
    return this.findById(scope, id);
  }

  /** Undoes a manual entry with one that swaps its debits and credits. */
  async reverse(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: ReverseJournalDto,
  ): Promise<JournalEntryDetailDto> {
    const current = await this.load(scope, id);
    if (current.sourceType !== JournalSource.Manual) {
      throw new BadRequestException(
        `${current.number} was posted by ${sourceLabel(current.sourceType).toLowerCase()}; undo it there (a payment is voided).`,
      );
    }
    const today = await this.support.today();
    const reversalId = await this.prisma
      .$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ id: string }[]>`
        SELECT id FROM journal_entries WHERE id = ${id} FOR UPDATE`;
        if (!locked) throw new NotFoundException('Journal entry not found.');
        const contactIds = [
          ...new Set(
            current.lines.flatMap((l) => (l.contact ? [l.contact.id] : [])),
          ),
        ].sort((a, b) => a.localeCompare(b));
        for (const contactId of contactIds) {
          await lockContact(tx, contactId, current.branchId);
        }
        const reversal = await this.posting.reverse(tx, id, {
          date: today < current.date ? current.date : today,
          sourceType: JournalSource.ManualReversal,
          sourceId: id,
          reference: current.number,
          memo: dto.reason
            ? `Reversal of ${current.number}: ${dto.reason}`
            : `Reversal of ${current.number}`,
          userId: user.id,
        });
        const saved = await tx.journalEntry.findUniqueOrThrow({
          where: { id: reversal.id },
          include: detailInclude,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.JournalEntry,
            entityId: saved.id,
            entityLabel: saved.number,
            action: AuditAction.CREATED,
            after: snapshot(saved),
          },
          tx,
        );
        return saved.id;
      })
      .catch((err: unknown) => {
        // Two reversals at once: the second meets the unique reversalOfId.
        if ((err as { code?: string }).code === 'P2002') {
          throw new ConflictException(`${current.number} is already reversed.`);
        }
        throw err;
      });
    return this.findById(scope, reversalId);
  }

  /** The lines with their accounts checked; contacts where they belong. */
  private async lines(dto: CreateJournalDto): Promise<DraftLine[]> {
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: dto.lines.map((l) => l.accountId) } },
      select: {
        id: true,
        code: true,
        name: true,
        systemKey: true,
        paymentMethodId: true,
      },
    });
    const byId = new Map(accounts.map((a) => [a.id, a]));
    const contactIds = [
      ...new Set(dto.lines.flatMap((l) => (l.contactId ? [l.contactId] : []))),
    ];
    const contacts = await this.prisma.contact.findMany({
      where: { id: { in: contactIds }, deletedAt: null },
      select: { id: true },
    });
    const known = new Set(contacts.map((c) => c.id));
    return dto.lines.map((line, index) => {
      const label = `lines[${index}]`;
      const account = byId.get(line.accountId);
      if (!account) {
        throw new BadRequestException(`${label}: account not found.`);
      }
      const forContacts = isContactAccount(account.systemKey);
      if (forContacts && !line.contactId) {
        throw new BadRequestException(
          `${label}: ${account.code} ${account.name} needs the customer or supplier (contactId).`,
        );
      }
      if (!forContacts && line.contactId) {
        throw new BadRequestException(
          `${label}: ${account.code} ${account.name} does not take a contact.`,
        );
      }
      if (line.contactId && !known.has(line.contactId)) {
        throw new BadRequestException(`${label}: contact not found.`);
      }
      return {
        account: { accountId: account.id },
        contactId: line.contactId ?? null,
        paymentMethodId: account.paymentMethodId,
        description: line.description,
        debit: new Decimal(line.debit ?? 0),
        credit: new Decimal(line.credit ?? 0),
      };
    });
  }

  /** A payment method the branch may use. */
  private async method(id: string, branchId: string) {
    const method = await this.prisma.paymentMethod.findFirst({
      where: { id, isActive: true, ...usableIn(branchId) },
      select: { id: true, directorId: true },
    });
    if (!method) {
      throw new BadRequestException(
        'paymentMethodId is not an active payment method of this branch.',
      );
    }
    return method;
  }

  /** What the lines leave over, on the account of the payment method. */
  private async moneyLine(
    tx: Tx,
    method: { id: string; directorId: string | null },
    lines: DraftLine[],
  ): Promise<DraftLine> {
    const over = lines.reduce(
      (total, line) => total.plus(line.debit).minus(line.credit),
      new Decimal(0),
    );
    if (over.isZero()) {
      throw new BadRequestException(
        'The lines balance already, so no money moved; leave out paymentMethodId.',
      );
    }
    const account = await this.posting.moneyAccount(tx, method);
    const side = over.gt(0) ? credit : debit;
    return side(account, over.abs(), { paymentMethodId: method.id });
  }

  private async lockContacts(
    tx: Tx,
    lines: DraftLine[],
    branchId: string,
  ): Promise<void> {
    const ids = [
      ...new Set(lines.flatMap((l) => (l.contactId ? [l.contactId] : []))),
    ].sort((a, b) => a.localeCompare(b));
    for (const id of ids) await lockContact(tx, id, branchId);
  }

  private async load(scope: BranchScope, id: string): Promise<DetailRow> {
    const row = await this.prisma.journalEntry.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Journal entry not found.');
    }
    return row;
  }
}

function toDto(row: ListRow | DetailRow): Plain<JournalEntryDto> {
  const amount = row.lines.reduce(
    (sum, line) => sum.plus(line.debit.toString()),
    new Decimal(0),
  );
  return {
    id: row.id,
    number: row.number,
    date: toCalendarDate(row.date),
    branch: row.branch,
    type: row.sourceType,
    typeLabel: sourceLabel(row.sourceType),
    sourceId: row.sourceId,
    reference: row.reference,
    memo: row.memo,
    amount: moneyText(amount)!,
    reversalOf: row.reversalOf,
    reversedBy: row.reversedBy,
    canReverse:
      row.sourceType === JournalSource.Manual &&
      !row.reversedBy &&
      !row.reversalOf,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}

function toDetail(row: DetailRow): JournalEntryDetailDto {
  return {
    ...toDto(row),
    lines: row.lines.map((line) => ({
      id: line.id,
      account: line.account,
      contact: line.contact,
      paymentMethod: line.paymentMethod,
      debit: moneyText(line.debit)!,
      credit: moneyText(line.credit)!,
      description: line.description,
    })),
  };
}

function snapshot(row: DetailRow): AuditSnapshot {
  return {
    number: row.number,
    date: toCalendarDate(row.date),
    branch: row.branch.code,
    type: row.sourceType,
    reference: row.reference,
    memo: row.memo,
    reversalOf: row.reversalOf?.number ?? null,
    lines: row.lines.map(
      (l) =>
        `${l.account.code} ${l.account.name}${l.contact ? ` (${l.contact.name})` : ''}: ${
          new Decimal(l.debit.toString()).gt(0)
            ? `Dr ${moneyText(l.debit)}`
            : `Cr ${moneyText(l.credit)}`
        }${l.description ? ` - ${l.description}` : ''}`,
    ),
  };
}
