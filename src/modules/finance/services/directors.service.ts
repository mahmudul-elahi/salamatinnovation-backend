import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type PaymentMethodType,
  Prisma,
  UserKind,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { branchRefSelect } from '../../accounting/dto/common.dto.js';
import { sourceLabel } from '../../accounting/ledger/journal-sources.js';
import {
  AccountingSupport,
  type BranchFilter,
} from '../../accounting/services/accounting-support.js';
import { AccountRulesService } from '../../accounts/services/account-rules.service.js';
import { AccountsService } from '../../accounts/services/accounts.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { PartyFilesService } from '../../contacts/party-files.service.js';
import { fileLinkSelect } from '../../files/files.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import type {
  CreateDirectorDto,
  DirectorBranchBalanceDto,
  DirectorDto,
  DirectorListQueryDto,
  DirectorMovementDto,
  DirectorMovementListDto,
  DirectorMovementQueryDto,
  DirectorTotalsDto,
  UpdateDirectorDto,
} from '../dto/director.dto.js';
import type { DirectorKind } from '../money-entry-rules.js';

const include = {
  photo: { select: fileLinkSelect },
  directorBranches: {
    include: { branch: { select: branchRefSelect } },
    orderBy: { branch: { code: 'asc' } },
  },
} satisfies Prisma.UserInclude;

type Row = Prisma.UserGetPayload<{ include: typeof include }>;

export interface MovementFilter {
  kind: DirectorKind;
  branches: BranchFilter;
  directorId?: string;
  from?: Date | null;
  to?: Date | null;
  search?: string;
}

interface SumRow {
  directorId: string;
  branchId: string;
  deposit: string;
  withdraw: string;
  deposits: number;
  withdrawals: number;
  lastDeposit: Date | null;
  lastWithdrawal: Date | null;
}

interface MovementRow {
  lineId: string;
  documentId: string | null;
  number: string;
  sourceType: string;
  sourceId: string | null;
  date: Date;
  title: string | null;
  note: string | null;
  directorId: string;
  directorName: string;
  branchId: string;
  branchCode: string;
  branchName: string;
  contactId: string | null;
  contactName: string | null;
  contactBusinessName: string | null;
  contactPhone: string | null;
  methodId: string | null;
  methodName: string | null;
  methodType: PaymentMethodType | null;
  amount: string;
  attachmentCount: number;
  createdById: string | null;
  createdByName: string | null;
}

/**
 * Lines on directors' current accounts that still stand: an entry that was
 * edited, deleted or voided, and the one that reversed it, are both left
 * out (Laravel removed the row).
 */
const STANDING = Prisma.sql`
  FROM journal_lines l
  JOIN accounts a ON a.id = l."accountId" AND a."directorId" IS NOT NULL
  JOIN journal_entries e ON e.id = l."entryId"
    AND e."reversalOfId" IS NULL
    AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r."reversalOfId" = e.id)`;

/**
 * Directors and their money. A deposit is a credit on the director's
 * current account and a withdrawal a debit, so what Laravel copied into
 * extra rows (an expense paid from a director's bKash, a customer paying
 * into it) counts without one. Figures cover the branches the user works in.
 */
@Injectable()
export class DirectorsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounts: AccountsService,
    private readonly rules: AccountRulesService,
    private readonly accounting: AccountingSupport,
    private readonly files: PartyFilesService,
  ) {}

  async list(
    scope: BranchScope,
    query: DirectorListQueryDto,
  ): Promise<PaginatedResult<DirectorDto>> {
    const branches = this.accounting.branches(scope, query.branchId);
    const search = query.search?.trim();
    const contains = (value: string) =>
      ({ contains: value, mode: 'insensitive' }) as const;
    const where: Prisma.UserWhereInput = {
      kind: UserKind.DIRECTOR,
      deletedAt: null,
      ...(search && {
        OR: [
          { name: contains(search) },
          { email: contains(search) },
          { phone: { contains: search } },
          { title: contains(search) },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include,
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    const sums = await this.sums(
      rows.map((r) => r.id),
      branches,
    );
    return createPaginatedResult(
      await Promise.all(
        rows.map(async (row) => ({
          ...toDto(row, sums, scope),
          ...(await this.photoLinks(row)),
        })),
      ),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(
    scope: BranchScope,
    id: string,
    branchId?: string,
  ): Promise<DirectorDto> {
    const branches = this.accounting.branches(scope, branchId);
    const row = await this.load(id);
    return {
      ...toDto(row, await this.sums([id], branches), scope),
      ...(await this.photoLinks(row)),
    };
  }

  /** Sets the director's photo (square WebP), replacing the previous one. */
  async setPhoto(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    file: FileToUpload | undefined,
  ): Promise<DirectorDto> {
    const before = await this.load(id);
    const stored = await this.files.storeImage(file, 'photo', actor.id);
    await this.files.replace(stored, before.photoFileId, () =>
      this.savePhoto(before, stored),
    );
    return this.findById(scope, id);
  }

  async removePhoto(scope: BranchScope, id: string): Promise<DirectorDto> {
    const before = await this.load(id);
    if (before.photoFileId) {
      await this.savePhoto(before, null);
      await this.files.discard(before.photoFileId);
    }
    return this.findById(scope, id);
  }

  private async savePhoto(before: Row, fileId: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: before.id },
        data: { photoFileId: fileId },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: before.id,
          entityLabel: before.email,
          action: AuditAction.UPDATED,
          before: { photo: before.photoFileId ? 'set' : null },
          after: {
            photo: fileId ? (before.photoFileId ? 'replaced' : 'set') : null,
          },
        },
        tx,
      );
    });
  }

  private async photoLinks(row: Row) {
    const [photoUrl, photoThumbUrl] = await Promise.all([
      this.files.link(row.photo),
      this.files.link(row.photo, 128),
    ]);
    return { photoUrl, photoThumbUrl };
  }

  /** The role a director gets when none is sent: the one named "Director". */
  private async defaultRoleId(): Promise<string> {
    const role = await this.prisma.role.findFirst({
      where: {
        name: { equals: 'Director', mode: 'insensitive' },
        apiClient: null,
      },
      select: { id: true },
    });
    if (!role) {
      throw new BadRequestException(
        'Send roleId: there is no role named "Director" to give by default.',
      );
    }
    return role.id;
  }

  async statistics(
    scope: BranchScope,
    id: string,
    branchId?: string,
  ): Promise<DirectorTotalsDto> {
    const { totalDeposit, totalWithdraw, balance } = await this.findById(
      scope,
      id,
      branchId,
    );
    return { totalDeposit, totalWithdraw, balance };
  }

  /** Per branch: linked ones, and any other their money went through. */
  async branchBalances(
    scope: BranchScope,
    id: string,
  ): Promise<DirectorBranchBalanceDto[]> {
    await this.load(id);
    return this.balancesIn(id, this.accounting.branches(scope));
  }

  async balancesIn(
    id: string,
    filter: BranchFilter,
  ): Promise<DirectorBranchBalanceDto[]> {
    const sums = await this.sums([id], filter);
    const branches = await this.prisma.branch.findMany({
      where: {
        OR: [
          { directors: { some: { directorId: id } } },
          { id: { in: sums.map((s) => s.branchId) } },
        ],
        ...(filter.all ? {} : { AND: { id: { in: filter.ids } } }),
      },
      select: branchRefSelect,
      orderBy: { code: 'asc' },
    });
    return branches.map((branch) => ({
      branch,
      ...totalsOf(sums.filter((s) => s.branchId === branch.id)),
    }));
  }

  // ---------------------------------------------------- deposits, withdrawals

  async movements(
    scope: BranchScope,
    kind: DirectorKind,
    query: DirectorMovementQueryDto,
  ): Promise<DirectorMovementListDto> {
    const filter: MovementFilter = {
      kind,
      branches: this.accounting.branches(scope, query.branchId),
      directorId: query.directorId,
      ...AccountingSupport.period(query),
      search: query.search?.trim(),
    };
    const where = movementWhere(filter);
    const [items, [totals]] = await Promise.all([
      this.movementRows(filter, {
        skip: query.skip,
        take: query.limit,
        ascending: query.sortOrder === 'asc',
      }),
      this.prisma.$queryRaw<{ count: number; amount: string }[]>`
        SELECT COUNT(*)::int AS count, COALESCE(SUM(l.debit + l.credit), 0)::text AS amount
        ${STANDING}
        ${DOCUMENT_JOIN}
        WHERE ${where}`,
    ]);
    return {
      ...createPaginatedResult(items, totals.count, query.page, query.limit),
      totalAmount: moneyText(totals.amount)!,
    };
  }

  /** `page` null gives every row (the PDF). */
  async movementRows(
    filter: MovementFilter,
    page: { skip: number; take: number; ascending?: boolean } | null,
  ): Promise<DirectorMovementDto[]> {
    const order = Prisma.raw(page?.ascending ? 'ASC' : 'DESC');
    const rows = await this.prisma.$queryRaw<MovementRow[]>`
      SELECT l.id AS "lineId", m.id AS "documentId",
             COALESCE(e.reference, e.number) AS number,
             e."sourceType", e."sourceId", l.date,
             COALESCE(m.title, e.memo) AS title, m.note,
             u.id AS "directorId", u.name AS "directorName",
             b.id AS "branchId", b.code AS "branchCode", b.name AS "branchName",
             c.id AS "contactId", c.name AS "contactName",
             c."businessName" AS "contactBusinessName", c.phone AS "contactPhone",
             pm.id AS "methodId", pm.name AS "methodName", pm.type AS "methodType",
             (l.debit + l.credit)::text AS amount,
             (SELECT COUNT(*) FROM money_entry_attachments x WHERE x."moneyEntryId" = m.id)::int
               AS "attachmentCount",
             w.id AS "createdById", w.name AS "createdByName"
      ${STANDING}
      ${DOCUMENT_JOIN}
      JOIN users u ON u.id = a."directorId"
      JOIN branches b ON b.id = l."branchId"
      LEFT JOIN payment_methods pm ON pm.id = COALESCE(m."paymentMethodId", l."paymentMethodId")
      LEFT JOIN contacts c ON c.id =
        (SELECT k."contactId" FROM journal_lines k
         WHERE k."entryId" = e.id AND k."contactId" IS NOT NULL LIMIT 1)
      LEFT JOIN users w ON w.id = e."createdById"
      WHERE ${movementWhere(filter)}
      ORDER BY l.date ${order}, e.seq ${order}, l."sortOrder"
      ${page ? Prisma.sql`LIMIT ${page.take} OFFSET ${page.skip}` : Prisma.empty}`;
    return rows.map(toMovement);
  }

  // ------------------------------------------------------------------ writes

  /**
   * For the super admin only, whatever permissions others hold.
   * The account (POST /users rules: role and branches within the actor's
   * reach, invitation by email), linked to the same branches for finance.
   */
  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    { password, ...dto }: CreateDirectorDto,
  ): Promise<DirectorDto> {
    if (!actor.isSuperAdmin) {
      throw new ForbiddenException('Only the super admin may add a director.');
    }
    const account = await this.accounts.create(
      actor,
      scope,
      {
        ...(dto as Plain<Omit<CreateDirectorDto, 'password'>>),
        roleId: dto.roleId ?? (await this.defaultRoleId()),
        kind: UserKind.DIRECTOR,
      },
      password,
    );
    await this.prisma.directorBranch.createMany({
      data: account.branches.map((b) => ({
        directorId: account.id,
        branchId: b.id,
      })),
      skipDuplicates: true,
    });
    return this.findById(scope, account.id);
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    { password, ...dto }: UpdateDirectorDto,
  ): Promise<DirectorDto> {
    await this.load(id);
    await this.accounts.update(actor, scope, id, dto, password);
    return this.findById(scope, id);
  }

  async setBranches(
    scope: BranchScope,
    id: string,
    branchIds: string[],
  ): Promise<DirectorDto> {
    const current = await this.load(id);
    if (branchIds.some((branchId) => !scope.canAccess(branchId))) {
      throw new ForbiddenException(
        'You can only choose branches you have access to.',
      );
    }
    if (branchIds.length > 0) {
      await this.rules.assertBranchesAssignable(scope, branchIds);
    }
    const keep = current.directorBranches
      .map((b) => b.branchId)
      .filter((branchId) => !scope.canAccess(branchId));
    const next = [...new Set([...branchIds, ...keep])];
    await this.prisma.$transaction(async (tx) => {
      await tx.directorBranch.deleteMany({
        where: { directorId: id, branchId: { notIn: next } },
      });
      await tx.directorBranch.createMany({
        data: next.map((branchId) => ({ directorId: id, branchId })),
        skipDuplicates: true,
      });
      const after = await tx.user.findUniqueOrThrow({ where: { id }, include });
      const codes = (row: Row) =>
        row.directorBranches.map((b) => b.branch.code);
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: id,
          entityLabel: current.email,
          action: AuditAction.UPDATED,
          before: { directorBranches: codes(current) },
          after: { directorBranches: codes(after) },
        },
        tx,
      );
    });
    return this.findById(scope, id);
  }

  /** Refused while the business and the director owe each other, or they own a method in use. */
  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const row = await this.load(id);
    // Every branch counts, also those the user does not see.
    const { balance } = totalsOf(await this.sums([id], { all: true }));
    if (!new Decimal(balance).isZero()) {
      throw new ConflictException(
        `${row.name} still has a balance; settle it first, or deactivate the account instead.`,
      );
    }
    const method = await this.prisma.paymentMethod.findFirst({
      where: { directorId: id, isActive: true },
      select: { name: true },
    });
    if (method) {
      throw new ConflictException(
        `${row.name} owns the payment method ${method.name}; deactivate it first.`,
      );
    }
    await this.accounts.remove(actor, scope, id);
  }

  /** A director that is not deleted, or 404. */
  async load(id: string): Promise<Row> {
    const row = await this.prisma.user.findFirst({
      where: { id, kind: UserKind.DIRECTOR, deletedAt: null },
      include,
    });
    if (!row) throw new NotFoundException('Director not found.');
    return row;
  }

  private async sums(ids: string[], filter: BranchFilter): Promise<SumRow[]> {
    if (ids.length === 0) return [];
    return this.prisma.$queryRaw<SumRow[]>`
      SELECT a."directorId", l."branchId",
             SUM(l.credit)::text AS deposit, SUM(l.debit)::text AS withdraw,
             (COUNT(*) FILTER (WHERE l.credit > 0))::int AS deposits,
             (COUNT(*) FILTER (WHERE l.debit > 0))::int AS withdrawals,
             MAX(l.date) FILTER (WHERE l.credit > 0) AS "lastDeposit",
             MAX(l.date) FILTER (WHERE l.debit > 0) AS "lastWithdrawal"
      ${STANDING}
      WHERE a."directorId" IN (${Prisma.join(ids)})
        AND ${AccountingSupport.sql(filter, 'l')}
      GROUP BY a."directorId", l."branchId"`;
  }
}

/** The deposit or withdrawal behind a line, when there is one. */
const DOCUMENT_JOIN = Prisma.sql`
  LEFT JOIN money_entries m ON m."journalEntryId" = e.id AND m."directorId" = a."directorId"`;

function movementWhere(filter: MovementFilter): Prisma.Sql {
  const like = filter.search
    ? `%${filter.search.replace(/[\\%_]/g, '\\$&')}%`
    : null;
  return Prisma.join(
    [
      filter.kind === 'DIRECTOR_DEPOSIT'
        ? Prisma.sql`l.credit > 0`
        : Prisma.sql`l.debit > 0`,
      AccountingSupport.sql(filter.branches, 'l'),
      ...(filter.directorId
        ? [Prisma.sql`a."directorId" = ${filter.directorId}`]
        : []),
      ...(filter.from ? [Prisma.sql`l.date >= ${filter.from}`] : []),
      ...(filter.to ? [Prisma.sql`l.date <= ${filter.to}`] : []),
      ...(like
        ? [
            Prisma.sql`(e.number ILIKE ${like} OR e.reference ILIKE ${like} OR e.memo ILIKE ${like} OR m.note ILIKE ${like})`,
          ]
        : []),
    ],
    ' AND ',
  );
}

/** Deposits - withdrawals, as Laravel's director statistics. */
export function totalsOf(
  sums: { deposit: string; withdraw: string }[],
): Plain<DirectorTotalsDto> {
  const add = (key: 'deposit' | 'withdraw') =>
    sums.reduce((total, s) => total.plus(s[key]), new Decimal(0));
  const deposit = add('deposit');
  const withdraw = add('withdraw');
  return {
    totalDeposit: deposit.toFixed(2),
    totalWithdraw: withdraw.toFixed(2),
    balance: deposit.minus(withdraw).toFixed(2),
  };
}

/** Without the photo links, which need signing. */
function toDto(
  row: Row,
  all: SumRow[],
  scope: BranchScope,
): Omit<DirectorDto, 'photoUrl' | 'photoThumbUrl'> {
  const sums = all.filter((s) => s.directorId === row.id);
  const last = (key: 'lastDeposit' | 'lastWithdrawal') => {
    const times = sums.flatMap((s) => (s[key] ? [s[key].getTime()] : []));
    return times.length ? toCalendarDate(new Date(Math.max(...times))) : null;
  };
  return {
    id: row.id,
    name: row.name,
    title: row.title,
    email: row.email,
    phone: row.phone,
    isActive: row.isActive,
    branches: row.directorBranches
      .map((b) => b.branch)
      .filter((b) => scope.canAccess(b.id)),
    ...totalsOf(sums),
    depositCount: sums.reduce((n, s) => n + s.deposits, 0),
    withdrawalCount: sums.reduce((n, s) => n + s.withdrawals, 0),
    lastDepositDate: last('lastDeposit'),
    lastWithdrawalDate: last('lastWithdrawal'),
    createdAt: row.createdAt,
  };
}

function toMovement(r: MovementRow): DirectorMovementDto {
  return {
    lineId: r.lineId,
    documentId: r.documentId,
    isAutomatic: r.documentId === null,
    number: r.number,
    type: r.sourceType,
    typeLabel: sourceLabel(r.sourceType),
    sourceId: r.sourceId,
    date: toCalendarDate(r.date),
    title: r.title ?? sourceLabel(r.sourceType),
    note: r.note,
    director: { id: r.directorId, name: r.directorName },
    branch: { id: r.branchId, code: r.branchCode, name: r.branchName },
    contact: r.contactId
      ? {
          id: r.contactId,
          name: r.contactName!,
          businessName: r.contactBusinessName,
          phone: r.contactPhone!,
        }
      : null,
    paymentMethod: r.methodId
      ? { id: r.methodId, name: r.methodName!, type: r.methodType! }
      : null,
    amount: moneyText(r.amount)!,
    attachmentCount: r.attachmentCount,
    createdBy: r.createdById
      ? { id: r.createdById, name: r.createdByName! }
      : null,
  };
}
