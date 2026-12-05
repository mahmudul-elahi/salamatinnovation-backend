import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AdjustmentType,
  ApprovalStatus,
  AuditAction,
  DocumentType,
  type Prisma,
  SerialStatus,
  StockReason,
  TrackingMode,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Plain } from '../../../common/types/plain.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import type {
  AdjustmentDetailDto,
  AdjustmentDto,
  AdjustmentItemInputDto,
  AdjustmentListQueryDto,
  CreateAdjustmentDto,
} from '../dto/adjustment.dto.js';
import {
  branchRefSelect,
  costText,
  stockVariantSelect,
  toStockVariant,
  userRefSelect,
} from '../dto/common.dto.js';
import { InventoryLedger } from '../ledger/inventory-ledger.service.js';
import type { StockEntry } from '../ledger/ledger.js';
import { RECEIVABLE, STATUS_WORDS } from '../ledger/serials.js';
import { type BranchInfo, STATUS_TEXT, StockSupport } from './stock-support.js';

export const ADJUSTMENT_SOURCE = 'STOCK_ADJUSTMENT';

/** The stock reason each type is posted with. */
export const ADJUSTMENT_REASON: Record<AdjustmentType, StockReason> = {
  DAMAGE: StockReason.DAMAGE,
  LOSS: StockReason.LOSS,
  FOUND: StockReason.FOUND,
  COUNT_CORRECTION: StockReason.COUNT_CORRECTION,
  OPENING: StockReason.OPENING,
};

/** Types that only take stock out, and those that only bring it in. */
const OUT_TYPES: ReadonlySet<AdjustmentType> = new Set([
  AdjustmentType.DAMAGE,
  AdjustmentType.LOSS,
]);
const IN_TYPES: ReadonlySet<AdjustmentType> = new Set([
  AdjustmentType.FOUND,
  AdjustmentType.OPENING,
]);

const listInclude = {
  branch: { select: branchRefSelect },
  createdBy: { select: userRefSelect },
  approvedBy: { select: userRefSelect },
  cancelledBy: { select: userRefSelect },
  items: { select: { quantity: true } },
} satisfies Prisma.StockAdjustmentInclude;

const detailInclude = {
  ...listInclude,
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      variant: { select: stockVariantSelect },
      serialUnit: { select: { id: true, serial: true } },
    },
  },
} satisfies Prisma.StockAdjustmentInclude;

type ListRow = Prisma.StockAdjustmentGetPayload<{
  include: typeof listInclude;
}>;
type DetailRow = Prisma.StockAdjustmentGetPayload<{
  include: typeof detailInclude;
}>;

interface PlannedItem {
  variantId: string;
  serialUnitId: string | null;
  serial: string | null;
  quantity: number;
  unitCost: string | null;
}

/**
 * Stock taken out or brought in outside buying and selling (Laravel
 * damage_products, plus loss, found goods, count corrections and opening
 * stock): a draft holds nothing; approving changes the stock at once.
 */
@Injectable()
export class AdjustmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly ledger: InventoryLedger,
    private readonly support: StockSupport,
  ) {}

  async list(
    scope: BranchScope,
    query: AdjustmentListQueryDto,
  ): Promise<PaginatedResult<AdjustmentDto>> {
    if (query.branchId && !scope.canAccess(query.branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    const search = query.search?.trim();
    const where: Prisma.StockAdjustmentWhereInput = {
      ...(query.branchId ? { branchId: query.branchId } : scope.where()),
      type: query.type,
      status: query.status,
      date: {
        gte: query.dateFrom ? fromCalendarDate(query.dateFrom) : undefined,
        lte: query.dateTo ? fromCalendarDate(query.dateTo) : undefined,
      },
      ...((query.variantId || query.serialUnitId) && {
        items: {
          some: {
            variantId: query.variantId,
            serialUnitId: query.serialUnitId,
          },
        },
      }),
      ...(search && {
        OR: [
          { number: { contains: search, mode: 'insensitive' } },
          { note: { contains: search, mode: 'insensitive' } },
          { items: { some: { serial: { contains: search.toUpperCase() } } } },
          {
            items: {
              some: {
                serialUnit: { serial: { contains: search.toUpperCase() } },
              },
            },
          },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.stockAdjustment.findMany({
        where,
        include: listInclude,
        orderBy: [{ date: order }, { createdAt: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.stockAdjustment.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<AdjustmentDetailDto> {
    return toDetail(
      await this.load(scope, id),
      this.support.costsVisible(user),
    );
  }

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateAdjustmentDto,
  ): Promise<AdjustmentDetailDto> {
    const branch = await this.support.ownBranch(
      scope,
      dto.branchId,
      'adjusted',
    );
    const date = await this.support.documentDate(dto.date);
    const items = await this.plan(branch, dto.type, dto.items);
    const docType =
      dto.type === AdjustmentType.DAMAGE
        ? DocumentType.DAMAGE
        : DocumentType.STOCK_ADJUSTMENT;

    const id = await this.prisma.$transaction(async (tx) => {
      const { value, number } = await this.sequences.next(tx, docType);
      const created = await tx.stockAdjustment.create({
        data: {
          number,
          numberValue: value,
          branchId: branch.id,
          type: dto.type,
          date,
          note: dto.note ?? null,
          createdById: user.id,
          items: {
            create: items.map((item, index) => ({
              ...item,
              sortOrder: index + 1,
            })),
          },
        },
        include: detailInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.StockAdjustment,
          entityId: created.id,
          entityLabel: created.number,
          action: AuditAction.CREATED,
          after: snapshot(created),
          sensitive: { costs: 'inventory:costs' },
        },
        tx,
      );
      return created.id;
    });
    return this.findById(user, scope, id);
  }

  async approve(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<AdjustmentDetailDto> {
    const current = await this.load(scope, id);
    const reason = ADJUSTMENT_REASON[current.type];
    const touched = await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const entries: StockEntry[] = current.items.map((item) =>
        item.quantity > 0
          ? {
              kind: 'in',
              branchId: current.branchId,
              variantId: item.variantId,
              reason,
              quantity: item.quantity,
              unitCost:
                item.unitCost === null
                  ? null
                  : new Decimal(item.unitCost.toString()),
              serials: item.serial ? [item.serial] : undefined,
              sourceLineId: item.id,
            }
          : {
              kind: 'out',
              branchId: current.branchId,
              variantId: item.variantId,
              reason,
              quantity: -item.quantity,
              serialUnitIds: item.serialUnitId
                ? [item.serialUnitId]
                : undefined,
              sourceLineId: item.id,
            },
      );
      const posted = await this.ledger.post(
        tx,
        {
          type: ADJUSTMENT_SOURCE,
          id,
          userId: user.id,
          details: { number: current.number },
        },
        entries,
      );
      // Units received for the first time now have a record: link the lines.
      const incoming = current.items.filter(
        (item) => item.serial && !item.serialUnitId,
      );
      if (incoming.length) {
        const units = await tx.serialUnit.findMany({
          where: { serial: { in: incoming.map((item) => item.serial!) } },
          select: { id: true, serial: true },
        });
        const bySerial = new Map(units.map((unit) => [unit.serial, unit.id]));
        for (const item of incoming) {
          await tx.stockAdjustmentItem.update({
            where: { id: item.id },
            data: { serialUnitId: bySerial.get(item.serial!) ?? null },
          });
        }
      }
      const saved = await tx.stockAdjustment.update({
        where: { id },
        data: {
          status: ApprovalStatus.APPROVED,
          approvedById: user.id,
          approvedAt: new Date(),
        },
        include: detailInclude,
      });
      await this.record(tx, current, saved);
      return posted.touched;
    });
    this.ledger.announce(touched);
    return this.findById(user, scope, id);
  }

  async cancel(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<AdjustmentDetailDto> {
    const current = await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const saved = await tx.stockAdjustment.update({
        where: { id },
        data: {
          status: ApprovalStatus.CANCELLED,
          cancelledById: user.id,
          cancelledAt: new Date(),
        },
        include: detailInclude,
      });
      await this.record(tx, current, saved);
    });
    return this.findById(user, scope, id);
  }

  /** Drafts only; approved adjustments are history. */
  async remove(scope: BranchScope, id: string): Promise<void> {
    const current = await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      await tx.stockAdjustment.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.StockAdjustment,
          entityId: id,
          entityLabel: current.number,
          action: AuditAction.DELETED,
          before: snapshot(current),
          sensitive: { costs: 'inventory:costs' },
        },
        tx,
      );
    });
  }

  /** The lines of a draft, checked against the branch's stock now. */
  private async plan(
    branch: BranchInfo,
    type: AdjustmentType,
    items: AdjustmentItemInputDto[],
  ): Promise<PlannedItem[]> {
    const reason = ADJUSTMENT_REASON[type];
    const lines = items.map((item, index) => {
      const label = `Item ${index + 1}`;
      if (item.serialUnitId !== undefined && item.serial !== undefined) {
        throw new BadRequestException(
          `${label}: give serialUnitId or serial, not both.`,
        );
      }
      const byUnit =
        item.serialUnitId !== undefined || item.serial !== undefined;
      let direction: 1 | -1;
      if (OUT_TYPES.has(type)) direction = -1;
      else if (IN_TYPES.has(type)) direction = 1;
      else if (item.quantity !== undefined)
        direction = item.quantity > 0 ? 1 : -1;
      else if (item.serialUnitId !== undefined) direction = -1;
      else {
        throw new BadRequestException(
          `${label}: give quantity (+ more than the count showed, - fewer).`,
        );
      }
      if (
        type !== AdjustmentType.COUNT_CORRECTION &&
        item.quantity !== undefined &&
        item.quantity < 0
      ) {
        throw new BadRequestException(
          `${label}: give a positive quantity; the type says whether it goes in or out.`,
        );
      }
      if (
        byUnit &&
        item.quantity !== undefined &&
        Math.abs(item.quantity) !== 1
      ) {
        throw new BadRequestException(`${label}: a serial unit is one unit.`);
      }
      if (
        !byUnit &&
        (item.variantId === undefined || item.quantity === undefined)
      ) {
        throw new BadRequestException(
          `${label}: give a serial unit (serialUnitId or serial), or variantId with quantity.`,
        );
      }
      if (direction === 1 && item.serialUnitId !== undefined) {
        throw new BadRequestException(
          `${label}: a unit coming in is given by its serial number (serial).`,
        );
      }
      if (direction === -1 && item.unitCost !== undefined) {
        throw new BadRequestException(
          `${label}: unitCost is for units coming in.`,
        );
      }
      return {
        label,
        byUnit,
        direction,
        serialUnitId: item.serialUnitId,
        serial:
          item.serial === undefined
            ? undefined
            : this.support.serial(item.serial, label),
        variantId: item.variantId,
        quantity: byUnit ? 1 : Math.abs(item.quantity!),
        unitCost: item.unitCost ?? null,
      };
    });

    const units = await this.support.units(
      lines.flatMap((l) => (l.serialUnitId ? [l.serialUnitId] : [])),
      lines.flatMap((l) => (l.serial ? [l.serial] : [])),
    );
    const seenUnits = new Set<string>();
    const resolved = lines.map((line) => {
      if (!line.byUnit)
        return { ...line, variantId: line.variantId!, unitId: null };
      const unit = line.serialUnitId
        ? units.byId.get(line.serialUnitId)
        : units.bySerial.get(line.serial!);
      const name = unit?.serial ?? line.serial ?? line.serialUnitId;
      if (seenUnits.has(name!)) {
        throw new BadRequestException(
          `${line.label}: serial ${name} is listed twice.`,
        );
      }
      seenUnits.add(name!);
      if (line.direction === -1) {
        if (!unit) {
          throw new BadRequestException(
            `${line.label}: serial ${name} not found.`,
          );
        }
        if (
          unit.status !== SerialStatus.IN_STOCK ||
          unit.branchId !== branch.id
        ) {
          const state =
            unit.status === SerialStatus.IN_STOCK
              ? ''
              : ` (${STATUS_WORDS[unit.status]})`;
          throw new BadRequestException(
            `${line.label}: serial ${unit.serial} is not in stock at ${branch.code}${state}.`,
          );
        }
      } else if (unit && !(RECEIVABLE[reason] ?? []).includes(unit.status)) {
        throw new BadRequestException(
          `${line.label}: serial ${unit.serial} cannot be received: it is ${unit.status === SerialStatus.IN_STOCK ? 'already in stock' : STATUS_WORDS[unit.status]}.`,
        );
      }
      if (unit && line.variantId && line.variantId !== unit.variantId) {
        throw new BadRequestException(
          `${line.label}: serial ${unit.serial} is not a unit of that variant.`,
        );
      }
      const variantId = unit?.variantId ?? line.variantId;
      if (!variantId) {
        throw new BadRequestException(
          `${line.label}: serial ${name} is new; give its variantId.`,
        );
      }
      return {
        ...line,
        variantId,
        serial:
          line.direction === 1 ? (unit?.serial ?? line.serial!) : undefined,
        unitId: unit?.id ?? null,
      };
    });

    const variants = await this.support.variants(
      resolved.map((l) => ({ variantId: l.variantId, label: l.label })),
    );
    const wanted = new Map<string, number>();
    const seenVariants = new Set<string>();
    for (const line of resolved) {
      const variant = variants.get(line.variantId)!;
      const serialProduct = variant.tracking === TrackingMode.SERIAL;
      if (serialProduct && !line.byUnit) {
        throw new BadRequestException(
          `${line.label}: ${variant.sku} is tracked by serial number; list its units.`,
        );
      }
      if (!serialProduct && line.byUnit) {
        throw new BadRequestException(
          `${line.label}: ${variant.sku} is not tracked by serial number.`,
        );
      }
      if (line.byUnit) continue;
      if (seenVariants.has(variant.id)) {
        throw new BadRequestException(
          `${line.label}: ${variant.sku} is listed twice.`,
        );
      }
      seenVariants.add(variant.id);
      if (line.direction === -1) wanted.set(variant.id, line.quantity);
    }
    await this.support.checkCounts(branch, wanted, variants);
    return resolved.map((line) => ({
      variantId: line.variantId,
      serialUnitId: line.unitId,
      serial: line.serial ?? null,
      quantity: line.direction * line.quantity,
      unitCost: line.direction === 1 ? line.unitCost : null,
    }));
  }

  private async assertDraft(
    tx: Prisma.TransactionClient,
    current: { id: string; number: string },
  ): Promise<void> {
    const status = await this.support.lockStatus(
      tx,
      'stock_adjustments',
      current.id,
    );
    if (status === null)
      throw new NotFoundException('Stock adjustment not found.');
    if (status !== ApprovalStatus.DRAFT) {
      throw new BadRequestException(
        `Adjustment ${current.number} is ${STATUS_TEXT[status]}; only a draft can be changed.`,
      );
    }
  }

  private async record(
    tx: Prisma.TransactionClient,
    before: DetailRow,
    after: DetailRow,
  ): Promise<void> {
    await this.audit.record(
      {
        entityType: AuditEntity.StockAdjustment,
        entityId: after.id,
        entityLabel: after.number,
        action: AuditAction.UPDATED,
        before: snapshot(before),
        after: snapshot(after),
        sensitive: { costs: 'inventory:costs' },
      },
      tx,
    );
  }

  private async load(scope: BranchScope, id: string): Promise<DetailRow> {
    const row = await this.prisma.stockAdjustment.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (!row || !scope.canAccess(row.branchId)) {
      throw new NotFoundException('Stock adjustment not found.');
    }
    return row;
  }
}

function toDto(row: ListRow | DetailRow): Plain<AdjustmentDto> {
  let unitsIn = 0;
  let unitsOut = 0;
  for (const item of row.items) {
    if (item.quantity > 0) unitsIn += item.quantity;
    else unitsOut -= item.quantity;
  }
  return {
    id: row.id,
    number: row.number,
    type: row.type,
    date: toCalendarDate(row.date),
    status: row.status,
    note: row.note,
    branch: row.branch,
    itemCount: row.items.length,
    unitsIn,
    unitsOut,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    cancelledBy: row.cancelledBy,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDetail(row: DetailRow, costs: boolean): AdjustmentDetailDto {
  return {
    ...toDto(row),
    items: row.items.map((item) => ({
      id: item.id,
      variant: toStockVariant(item.variant),
      serialUnit: item.serialUnit,
      serial: item.serial,
      quantity: item.quantity,
      unitCost: costs ? costText(item.unitCost) : null,
    })),
  };
}

function snapshot(row: DetailRow): AuditSnapshot {
  return {
    number: row.number,
    type: row.type,
    date: toCalendarDate(row.date),
    status: row.status,
    branch: row.branch.code,
    note: row.note,
    items: row.items.map((item) => {
      const unit = item.serialUnit?.serial ?? item.serial;
      const what = unit ? `${item.variant.sku} #${unit}` : item.variant.sku;
      return `${item.quantity > 0 ? '+' : ''}${item.quantity} ${what}`;
    }),
    costs: row.items
      .filter((item) => item.unitCost !== null)
      .map((item) => `${item.variant.sku}: ${costText(item.unitCost)}`),
  };
}
