import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AssetAction,
  type AssetCategory,
  AssetCondition,
  AssetStatus,
  AuditAction,
  type Prisma,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
  todayIn,
} from '../../common/time/calendar-date.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { userRefSelect } from '../accounting/dto/common.dto.js';
import {
  employeeName,
  employeeRef,
  employeeRefSelect,
} from '../attendance/services/attendance-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import { assetValue } from './asset-value.js';
import type {
  AssetCategoryDto,
  AssetDto,
  AssetHistoryDto,
  AssetMoveInputDto,
  AssetQueryDto,
  AssetSummaryDto,
  AssignAssetDto,
  CreateAssetCategoryDto,
  CreateAssetDto,
  OwnAssetDto,
  RepairAssetDto,
  ReturnAssetDto,
  UpdateAssetCategoryDto,
  UpdateAssetDto,
} from './assets.dto.js';

type Tx = Prisma.TransactionClient;

const include = {
  category: true,
  holder: { select: employeeRefSelect },
} satisfies Prisma.AssetInclude;
type Row = Prisma.AssetGetPayload<{ include: typeof include }>;
type Move = Omit<Prisma.AssetMoveUncheckedCreateInput, 'assetId' | 'date'>;

const AFTER_RETURN: Record<AssetCondition, AssetStatus> = {
  GOOD: AssetStatus.AVAILABLE,
  NEEDS_REPAIR: AssetStatus.MAINTENANCE,
  DAMAGED: AssetStatus.MAINTENANCE,
  LOST: AssetStatus.RETIRED,
};

/** Company property: who has it, what happened to it, what it is worth. */
@Injectable()
export class AssetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  // ------------------------------------------------------------ categories

  async categories(): Promise<AssetCategoryDto[]> {
    const rows = await this.prisma.assetCategory.findMany({
      include: { _count: { select: { assets: true } } },
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => categoryDto(row, row._count.assets));
  }

  createCategory(dto: CreateAssetCategoryDto): Promise<AssetCategoryDto> {
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.assetCategory.create({ data: dto });
      await this.recordCategory(tx, null, saved);
      return categoryDto(saved, 0);
    });
  }

  /** A new prefix counts for new assets only. */
  async updateCategory(
    id: string,
    dto: UpdateAssetCategoryDto,
  ): Promise<AssetCategoryDto> {
    const before = await this.loadCategory(id);
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.assetCategory.update({
        where: { id },
        data: dto,
      });
      await this.recordCategory(tx, before, saved);
      return categoryDto(
        saved,
        await tx.asset.count({ where: { categoryId: id } }),
      );
    });
  }

  async removeCategory(id: string): Promise<void> {
    const before = await this.loadCategory(id);
    const used = await this.prisma.asset.count({ where: { categoryId: id } });
    if (used > 0) {
      throw new ConflictException(`${used} asset(s) are in this category.`);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.assetCategory.delete({ where: { id } });
      await this.recordCategory(tx, before, null);
    });
  }

  // ---------------------------------------------------------------- assets

  async list(query: AssetQueryDto) {
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.AssetWhereInput = {
      status: query.status,
      categoryId: query.categoryId,
      holderId: query.holderId,
      ...(search && {
        OR: [
          { name: contains },
          { code: contains },
          { serial: contains },
          { holder: { user: { name: contains } } },
        ],
      }),
    };
    const [rows, total, today] = await Promise.all([
      this.prisma.asset.findMany({
        where,
        include,
        orderBy: [{ createdAt: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.asset.count({ where }),
      this.today(),
    ]);
    return createPaginatedResult(
      rows.map((row) => toDto(row, today)),
      total,
      query.page,
      query.limit,
    );
  }

  async summary(): Promise<AssetSummaryDto> {
    const [rows, today] = await Promise.all([
      this.prisma.asset.findMany({
        select: {
          status: true,
          purchaseCost: true,
          purchaseDate: true,
          category: true,
        },
      }),
      this.today(),
    ]);
    const count = (status: AssetStatus) =>
      rows.filter((row) => row.status === status).length;
    let cost = new Decimal(0);
    let value = new Decimal(0);
    for (const row of rows) {
      if (row.status === AssetStatus.RETIRED) continue;
      cost = cost.plus(row.purchaseCost?.toString() ?? 0);
      value = value.plus(valueOf(row, today) ?? 0);
    }
    return {
      available: count(AssetStatus.AVAILABLE),
      assigned: count(AssetStatus.ASSIGNED),
      maintenance: count(AssetStatus.MAINTENANCE),
      retired: count(AssetStatus.RETIRED),
      purchaseCost: cost.toFixed(2),
      currentValue: value.toFixed(2),
    };
  }

  /** What the signed-in employee has. */
  async listOwn(employeeId: string): Promise<OwnAssetDto[]> {
    const rows = await this.prisma.asset.findMany({
      where: { holderId: employeeId },
      include,
      orderBy: { code: 'asc' },
    });
    return rows.map(ownDto);
  }

  async findById(id: string): Promise<AssetDto> {
    return toDto(await this.load(this.prisma, id), await this.today());
  }

  async history(id: string): Promise<AssetHistoryDto> {
    const asset = await this.findById(id);
    const rows = await this.prisma.assetMove.findMany({
      where: { assetId: id },
      include: {
        employee: { select: employeeRefSelect },
        createdBy: { select: userRefSelect },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
    });
    return {
      asset,
      items: rows.map((row) => ({
        id: row.id,
        action: row.action,
        date: toCalendarDate(row.date),
        employee: row.employee && employeeRef(row.employee),
        condition: row.condition,
        cost: moneyText(row.cost),
        note: row.note,
        createdBy: row.createdBy,
        createdAt: row.createdAt,
      })),
    };
  }

  async create(userId: string, dto: CreateAssetDto): Promise<AssetDto> {
    const today = await this.today();
    return this.prisma.$transaction(async (tx) => {
      const category = await tx.assetCategory.findUnique({
        where: { id: dto.categoryId },
      });
      if (!category?.isActive) {
        throw new BadRequestException('categoryId: no such active category.');
      }
      const saved = await tx.asset.create({
        data: {
          ...columns(dto),
          categoryId: category.id,
          name: dto.name,
          code: dto.code ?? (await this.nextCode(tx, category.id)),
          history: {
            create: {
              action: AssetAction.PURCHASED,
              date: dto.purchaseDate
                ? fromCalendarDate(dto.purchaseDate)
                : today,
              cost: dto.purchaseCost,
              createdById: userId,
            },
          },
        },
        include,
      });
      await this.record(tx, null, saved);
      return toDto(saved, today);
    });
  }

  async update(id: string, dto: UpdateAssetDto): Promise<AssetDto> {
    if (dto.categoryId) await this.loadCategory(dto.categoryId);
    const today = await this.today();
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      const saved = await tx.asset.update({
        where: { id },
        data: {
          ...columns(dto),
          categoryId: dto.categoryId,
          name: dto.name,
          code: dto.code,
        },
        include,
      });
      await this.record(tx, before, saved);
      return toDto(saved, today);
    });
  }

  /** Only one entered by mistake; others are retired. */
  async remove(id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if ((await tx.assetMove.count({ where: { assetId: id } })) > 1) {
        throw new ConflictException('This asset has a history. Retire it.');
      }
      await tx.asset.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  // ----------------------------------------------------------------- moves

  /** From whoever has it: that is recorded as a return in good order. */
  async assign(
    userId: string,
    id: string,
    dto: AssignAssetDto,
  ): Promise<AssetDto> {
    const employee = await this.prisma.employee.findFirst({
      where: {
        userId: dto.employeeId,
        user: { isActive: true, deletedAt: null },
      },
      select: { userId: true },
    });
    if (!employee) {
      throw new BadRequestException('employeeId: no such active employee.');
    }
    return this.move(
      userId,
      id,
      dto,
      [AssetStatus.AVAILABLE, AssetStatus.ASSIGNED],
      (asset) => {
        if (asset.holderId === dto.employeeId) {
          throw new ConflictException('They have it already.');
        }
        return {
          status: AssetStatus.ASSIGNED,
          holderId: dto.employeeId,
          moves: [
            ...(asset.holderId
              ? [
                  {
                    action: AssetAction.RETURNED,
                    employeeId: asset.holderId,
                    condition: AssetCondition.GOOD,
                  },
                ]
              : []),
            {
              action: AssetAction.ASSIGNED,
              employeeId: dto.employeeId,
              note: dto.note,
            },
          ],
        };
      },
    );
  }

  giveBack(userId: string, id: string, dto: ReturnAssetDto): Promise<AssetDto> {
    return this.move(userId, id, dto, [AssetStatus.ASSIGNED], (asset) => ({
      status: AFTER_RETURN[dto.condition],
      moves: [
        {
          action: AssetAction.RETURNED,
          employeeId: asset.holderId,
          condition: dto.condition,
          note: dto.note,
        },
      ],
    }));
  }

  repair(userId: string, id: string, dto: RepairAssetDto): Promise<AssetDto> {
    return this.move(
      userId,
      id,
      dto,
      [AssetStatus.AVAILABLE, AssetStatus.MAINTENANCE],
      () => ({
        status:
          dto.finished === false
            ? AssetStatus.MAINTENANCE
            : AssetStatus.AVAILABLE,
        moves: [
          { action: AssetAction.REPAIRED, cost: dto.cost, note: dto.note },
        ],
      }),
    );
  }

  retire(
    userId: string,
    id: string,
    dto: AssetMoveInputDto,
  ): Promise<AssetDto> {
    return this.move(
      userId,
      id,
      dto,
      [AssetStatus.AVAILABLE, AssetStatus.MAINTENANCE],
      () => ({
        status: AssetStatus.RETIRED,
        moves: [{ action: AssetAction.RETIRED, note: dto.note }],
      }),
    );
  }

  restore(
    userId: string,
    id: string,
    dto: AssetMoveInputDto,
  ): Promise<AssetDto> {
    return this.move(userId, id, dto, [AssetStatus.RETIRED], () => ({
      status: AssetStatus.AVAILABLE,
      moves: [{ action: AssetAction.RESTORED, note: dto.note }],
    }));
  }

  private async move(
    userId: string,
    id: string,
    dto: AssetMoveInputDto,
    from: AssetStatus[],
    plan: (asset: Row) => {
      status: AssetStatus;
      holderId?: string;
      moves: Move[];
    },
  ): Promise<AssetDto> {
    const today = await this.today();
    const date = dto.date ? fromCalendarDate(dto.date) : today;
    if (date > today) throw new BadRequestException('date is in the future.');
    return this.prisma.$transaction(async (tx) => {
      const before = await this.lock(tx, id);
      if (!from.includes(before.status)) {
        throw new ConflictException(
          `The asset is ${before.status}; this needs ${from.join(' or ')}.`,
        );
      }
      const { status, holderId = null, moves } = plan(before);
      for (const data of moves) {
        await tx.assetMove.create({
          data: { ...data, assetId: id, date, createdById: userId },
        });
      }
      const saved = await tx.asset.update({
        where: { id },
        data: { status, holderId },
        include,
      });
      await this.record(tx, before, saved);
      return toDto(saved, today);
    });
  }

  // ---------------------------------------------------------------- shared

  /** The category's next number whose code nobody typed in before. */
  private async nextCode(tx: Tx, categoryId: string): Promise<string> {
    for (;;) {
      const { prefix, lastNumber } = await tx.assetCategory.update({
        where: { id: categoryId },
        data: { lastNumber: { increment: 1 } },
      });
      const code = `${prefix}${String(lastNumber).padStart(4, '0')}`;
      if (!(await tx.asset.count({ where: { code } }))) return code;
    }
  }

  private async today(): Promise<Date> {
    return todayIn((await this.settings.get(COMPANY_SETTINGS)).timeZone);
  }

  private async lock(tx: Tx, id: string): Promise<Row> {
    await tx.$queryRaw`SELECT id FROM assets WHERE id = ${id} FOR UPDATE`;
    return this.load(tx, id);
  }

  private async load(db: Tx | PrismaService, id: string): Promise<Row> {
    const row = await db.asset.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Asset not found.');
    return row;
  }

  private async loadCategory(id: string): Promise<AssetCategory> {
    const row = await this.prisma.assetCategory.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Asset category not found.');
    return row;
  }

  private record(tx: Tx, before: Row | null, after: Row | null): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.Asset,
        entityId: row.id,
        entityLabel: `${row.code} ${row.name}`,
        ...change(before && snapshot(before), after && snapshot(after)),
      },
      tx,
    );
  }

  private recordCategory(
    tx: Tx,
    before: AssetCategory | null,
    after: AssetCategory | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.AssetCategory,
        entityId: row.id,
        entityLabel: row.name,
        ...change(
          before && categorySnapshot(before),
          after && categorySnapshot(after),
        ),
      },
      tx,
    );
  }
}

const change = (before: AuditSnapshot | null, after: AuditSnapshot | null) => ({
  action: !before
    ? AuditAction.CREATED
    : after
      ? AuditAction.UPDATED
      : AuditAction.DELETED,
  ...(before && { before }),
  ...(after && { after }),
});

const day = (value: string | null | undefined) =>
  value ? fromCalendarDate(value) : value;

const columns = (dto: UpdateAssetDto) => ({
  serial: dto.serial,
  purchaseDate: day(dto.purchaseDate) as Date | null | undefined,
  purchaseCost: dto.purchaseCost,
  warrantyUntil: day(dto.warrantyUntil) as Date | null | undefined,
  location: dto.location,
  note: dto.note,
});

function valueOf(
  row: Pick<Row, 'status' | 'purchaseCost' | 'purchaseDate' | 'category'>,
  today: Date,
): Decimal | null {
  if (row.purchaseCost === null) return null;
  if (row.status === AssetStatus.RETIRED) return new Decimal(0);
  return assetValue(
    {
      purchaseCost: row.purchaseCost.toString(),
      purchaseDate: row.purchaseDate,
    },
    {
      depreciationRate: row.category.depreciationRate.toString(),
      lifespanMonths: row.category.lifespanMonths,
    },
    today,
  );
}

const ownDto = (row: Row) => ({
  id: row.id,
  code: row.code,
  name: row.name,
  serial: row.serial,
  category: { id: row.category.id, name: row.category.name },
});

const toDto = (row: Row, today: Date): AssetDto => ({
  ...ownDto(row),
  status: row.status,
  holder: row.holder && employeeRef(row.holder),
  purchaseDate: row.purchaseDate && toCalendarDate(row.purchaseDate),
  purchaseCost: moneyText(row.purchaseCost),
  currentValue: moneyText(valueOf(row, today)),
  warrantyUntil: row.warrantyUntil && toCalendarDate(row.warrantyUntil),
  location: row.location,
  note: row.note,
  createdAt: row.createdAt,
});

const categoryDto = (
  row: AssetCategory,
  assetCount: number,
): AssetCategoryDto => ({
  id: row.id,
  name: row.name,
  prefix: row.prefix,
  depreciationRate: row.depreciationRate.toFixed(2),
  lifespanMonths: row.lifespanMonths,
  isActive: row.isActive,
  assetCount,
});

const categorySnapshot = (row: AssetCategory): AuditSnapshot => ({
  name: row.name,
  prefix: row.prefix,
  depreciationRate: row.depreciationRate.toString(),
  lifespanMonths: row.lifespanMonths,
  isActive: row.isActive,
});

const snapshot = (row: Row): AuditSnapshot => ({
  code: row.code,
  name: row.name,
  category: row.category.name,
  serial: row.serial,
  purchaseDate: row.purchaseDate && toCalendarDate(row.purchaseDate),
  purchaseCost: moneyText(row.purchaseCost),
  warrantyUntil: row.warrantyUntil && toCalendarDate(row.warrantyUntil),
  location: row.location,
  note: row.note,
  status: row.status,
  holder: row.holder && employeeName(row.holder),
});
