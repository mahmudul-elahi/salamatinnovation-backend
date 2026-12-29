import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AccountType,
  AuditAction,
  Prisma,
  SystemAccount,
} from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { Plain } from '../../../common/types/plain.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { nextChild } from '../../accounting/ledger/chart.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type {
  CreateMoneyCategoryDto,
  MoneyCategoryDto,
  UpdateMoneyCategoryDto,
} from '../dto/category.dto.js';
import type { CategoryKind } from '../money-entry-rules.js';

type Tx = Prisma.TransactionClient;

const GROUPS: Record<
  CategoryKind,
  { group: SystemAccount; type: AccountType }
> = {
  EXPENSE: { group: SystemAccount.EXPENSES, type: AccountType.EXPENSE },
  INCOME: { group: SystemAccount.OTHER_INCOME, type: AccountType.INCOME },
};

const LOGO_MAX_EDGE = 256;

const include = {
  _count: { select: { moneyEntries: { where: { deletedAt: null } } } },
} satisfies Prisma.AccountInclude;

type Row = Prisma.AccountGetPayload<{ include: typeof include }>;

/**
 * Expense and income categories: accounts under the Expenses (5900) and
 * Other income (4900) groups, shared by every branch as in Laravel.
 */
@Injectable()
export class MoneyCategoriesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    kind: CategoryKind,
    query: PaginationDto,
  ): Promise<PaginatedResult<MoneyCategoryDto>> {
    const search = query.search?.trim();
    const where: Prisma.AccountWhereInput = {
      parent: { systemKey: GROUPS[kind].group },
      deletedAt: null,
      ...(search && { name: { contains: search, mode: 'insensitive' } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.account.findMany({
        where,
        include,
        orderBy: { name: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.account.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(kind: CategoryKind, id: string): Promise<MoneyCategoryDto> {
    return this.toDto(await this.load(kind, id));
  }

  async create(
    kind: CategoryKind,
    dto: CreateMoneyCategoryDto,
  ): Promise<MoneyCategoryDto> {
    const { group, type } = GROUPS[kind];
    const row = await this.prisma.$transaction(async (tx) => {
      const { parentId, code } = await nextChild(tx, group);
      await this.assertNameFree(tx, parentId, dto.name);
      const created = await tx.account.create({
        data: {
          code,
          name: dto.name,
          type,
          parentId,
          isActive: dto.isActive ?? true,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, created);
      return created;
    });
    return this.toDto(row);
  }

  async update(
    kind: CategoryKind,
    id: string,
    dto: UpdateMoneyCategoryDto,
  ): Promise<MoneyCategoryDto> {
    const current = await this.load(kind, id);
    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.name && dto.name !== current.name) {
        const { parentId } = await nextChild(tx, GROUPS[kind].group);
        await this.assertNameFree(tx, parentId, dto.name, id);
      }
      const updated = await tx.account.update({
        where: { id },
        data: { name: dto.name, isActive: dto.isActive },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, updated);
      return updated;
    });
    return this.toDto(row);
  }

  /**
   * Refused while entries stand on it. The journal keeps the lines of deleted
   * entries (booked and reversed), so a category that had some is hidden, not
   * removed.
   */
  async remove(kind: CategoryKind, id: string): Promise<void> {
    const current = await this.load(kind, id);
    await this.prisma.$transaction(async (tx) => {
      // Locked, so nothing is booked to it between the check and the delete.
      await tx.$queryRaw`SELECT id FROM accounts WHERE id = ${id} FOR UPDATE`;
      const [entries, deleted, [{ balance }]] = await Promise.all([
        tx.moneyEntry.count({ where: { accountId: id, deletedAt: null } }),
        tx.moneyEntry.count({
          where: { accountId: id, deletedAt: { not: null } },
        }),
        tx.$queryRaw<{ balance: string | null }[]>`
          SELECT SUM(debit - credit)::text AS balance
          FROM journal_lines WHERE "accountId" = ${id}`,
      ]);
      // A balance without entries comes from the journal, booked by hand.
      if (entries > 0 || Number(balance ?? 0) !== 0) {
        throw new ConflictException(
          `Entries were booked to ${current.name}; close it instead (isActive: false).`,
        );
      }
      if (deleted > 0 || balance !== null) {
        await tx.account.update({
          where: { id },
          data: { isActive: false, deletedAt: new Date(), logoFileId: null },
        });
      } else {
        await tx.account.delete({ where: { id } });
      }
      await this.record(tx, AuditAction.DELETED, current, null);
    });
    await this.images.delete(current.logoFileId);
  }

  async setLogo(
    kind: CategoryKind,
    id: string,
    file: Buffer | null,
  ): Promise<MoneyCategoryDto> {
    const current = await this.load(kind, id);
    const logoFileId = file
      ? await this.images.store(file, LOGO_MAX_EDGE, 'Logo')
      : null;
    let row: Row;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.account.update({
          where: { id },
          data: { logoFileId },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.MoneyCategory,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: { logo: current.logoFileId ? 'set' : null },
            after: {
              logo: logoFileId
                ? current.logoFileId
                  ? 'replaced'
                  : 'set'
                : null,
            },
          },
          tx,
        );
        return updated;
      });
    } catch (err) {
      await this.images.delete(logoFileId);
      throw err;
    }
    await this.images.delete(current.logoFileId);
    return this.toDto(row);
  }

  private async load(kind: CategoryKind, id: string): Promise<Row> {
    const row = await this.prisma.account.findFirst({
      where: {
        id,
        parent: { systemKey: GROUPS[kind].group },
        deletedAt: null,
      },
      include,
    });
    if (!row) throw new NotFoundException('Category not found.');
    return row;
  }

  /** Call with the group locked (nextChild), so the answer holds. */
  private async assertNameFree(
    tx: Tx,
    parentId: string,
    name: string,
    exceptId?: string,
  ): Promise<void> {
    const taken = await tx.account.findFirst({
      where: {
        parentId,
        deletedAt: null,
        name: { equals: name, mode: 'insensitive' },
        NOT: exceptId ? { id: exceptId } : undefined,
      },
      select: { name: true },
    });
    if (taken) {
      throw new ConflictException(
        `A category named ${taken.name} already exists.`,
      );
    }
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    const snapshot = (r: Row) => ({
      code: r.code,
      name: r.name,
      isActive: r.isActive,
    });
    await this.audit.record(
      {
        entityType: AuditEntity.MoneyCategory,
        entityId: row.id,
        entityLabel: row.name,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private toDto(row: Row): Plain<MoneyCategoryDto> {
    return {
      id: row.id,
      code: row.code,
      name: row.name,
      logoUrl: this.images.url(row.logoFileId),
      isActive: row.isActive,
      entryCount: row._count.moneyEntries,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}
