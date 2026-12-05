import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApprovalStatus,
  AuditAction,
  DocumentType,
  type Prisma,
  SerialStatus,
  TrackingMode,
} from '@prisma/client';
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
import {
  branchRefSelect,
  stockVariantSelect,
  toStockVariant,
  userRefSelect,
} from '../dto/common.dto.js';
import type {
  ApproveTransferDto,
  CreateTransferDto,
  TransferDetailDto,
  TransferDto,
  TransferListQueryDto,
} from '../dto/transfer.dto.js';
import { InventoryLedger } from '../ledger/inventory-ledger.service.js';
import type { StockMove } from '../ledger/ledger.js';
import { STATUS_WORDS } from '../ledger/serials.js';
import { STATUS_TEXT, StockSupport } from './stock-support.js';

export const TRANSFER_SOURCE = 'STOCK_TRANSFER';

const listInclude = {
  fromBranch: { select: branchRefSelect },
  toBranch: { select: branchRefSelect },
  handedOverBy: { select: userRefSelect },
  receivedBy: { select: userRefSelect },
  createdBy: { select: userRefSelect },
  approvedBy: { select: userRefSelect },
  cancelledBy: { select: userRefSelect },
  items: { select: { quantity: true } },
} satisfies Prisma.StockTransferInclude;

const detailInclude = {
  ...listInclude,
  items: {
    orderBy: { sortOrder: 'asc' },
    include: {
      variant: { select: stockVariantSelect },
      serialUnit: { select: { id: true, serial: true } },
    },
  },
} satisfies Prisma.StockTransferInclude;

type ListRow = Prisma.StockTransferGetPayload<{ include: typeof listInclude }>;
type DetailRow = Prisma.StockTransferGetPayload<{
  include: typeof detailInclude;
}>;

interface Line {
  label: string;
  byUnit: boolean;
  serialUnitId?: string;
  serial?: string;
  variantId?: string;
  quantity: number;
}

interface PlannedItem {
  variantId: string;
  serialUnitId: string | null;
  quantity: number;
}

/**
 * Stock sent between branches (Laravel stock_transfers): a draft holds
 * nothing; approving moves every unit and count at once, under lock, with
 * who handed the goods over and who received them.
 */
@Injectable()
export class TransfersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly ledger: InventoryLedger,
    private readonly support: StockSupport,
  ) {}

  async list(
    scope: BranchScope,
    query: TransferListQueryDto,
  ): Promise<PaginatedResult<TransferDto>> {
    for (const id of [query.branchId, query.fromBranchId, query.toBranchId]) {
      if (id && !scope.canAccess(id)) {
        throw new ForbiddenException('You do not work in this branch.');
      }
    }
    const either =
      query.branchId ??
      (query.fromBranchId || query.toBranchId ? undefined : scope.branchId);
    const search = query.search?.trim();
    const and: Prisma.StockTransferWhereInput[] = [];
    if (either)
      and.push({ OR: [{ fromBranchId: either }, { toBranchId: either }] });
    else if (!scope.hasAllAccess && !query.fromBranchId && !query.toBranchId) {
      const ids = [...(scope.accessible as readonly string[])];
      and.push({
        OR: [{ fromBranchId: { in: ids } }, { toBranchId: { in: ids } }],
      });
    }
    if (search) {
      and.push({
        OR: [
          { number: { contains: search, mode: 'insensitive' } },
          { note: { contains: search, mode: 'insensitive' } },
          {
            items: {
              some: {
                serialUnit: { serial: { contains: search.toUpperCase() } },
              },
            },
          },
        ],
      });
    }
    const where: Prisma.StockTransferWhereInput = {
      AND: and,
      fromBranchId: query.fromBranchId,
      toBranchId: query.toBranchId,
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
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.stockTransfer.findMany({
        where,
        include: listInclude,
        orderBy: [{ date: order }, { numberValue: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.stockTransfer.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<TransferDetailDto> {
    return toDetail(await this.load(scope, id));
  }

  async create(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateTransferDto,
  ): Promise<TransferDetailDto> {
    const from = await this.support.ownBranch(
      scope,
      dto.fromBranchId,
      'sending',
    );
    const to = await this.support.activeBranch(dto.toBranchId, 'receiving');
    if (from.id === to.id) {
      throw new BadRequestException('A transfer goes to another branch.');
    }
    const date = await this.support.documentDate(dto.date);
    const items = await this.plan(from, dto);

    const id = await this.prisma.$transaction(async (tx) => {
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.STOCK_TRANSFER,
      );
      const created = await tx.stockTransfer.create({
        data: {
          number,
          numberValue: value,
          fromBranchId: from.id,
          toBranchId: to.id,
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
          entityType: AuditEntity.StockTransfer,
          entityId: created.id,
          entityLabel: created.number,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created.id;
    });
    return this.findById(scope, id);
  }

  async approve(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: ApproveTransferDto,
  ): Promise<TransferDetailDto> {
    const current = await this.load(scope, id);
    const handedOverBy = dto.handedOverById
      ? await this.support.activeUser(dto.handedOverById, 'handedOverById')
      : null;
    const receivedBy = dto.receivedById
      ? await this.support.activeUser(dto.receivedById, 'receivedById')
      : null;

    const touched = await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const entries: StockMove[] = current.items.map((item) => ({
        kind: 'move',
        fromBranchId: current.fromBranchId,
        toBranchId: current.toBranchId,
        variantId: item.variantId,
        quantity: item.quantity,
        serialUnitIds: item.serialUnitId ? [item.serialUnitId] : undefined,
        sourceLineId: item.id,
      }));
      const posted = await this.ledger.post(
        tx,
        {
          type: TRANSFER_SOURCE,
          id,
          userId: user.id,
          details: {
            number: current.number,
            handedOverBy: handedOverBy && {
              id: handedOverBy.id,
              name: handedOverBy.name,
            },
            receivedBy: receivedBy && {
              id: receivedBy.id,
              name: receivedBy.name,
            },
          },
        },
        entries,
      );
      const saved = await tx.stockTransfer.update({
        where: { id },
        data: {
          status: ApprovalStatus.APPROVED,
          approvedById: user.id,
          approvedAt: new Date(),
          handedOverById: handedOverBy?.id ?? null,
          receivedById: receivedBy?.id ?? null,
        },
        include: detailInclude,
      });
      await this.record(tx, current, saved);
      return posted.touched;
    });
    this.ledger.announce(touched);
    return this.findById(scope, id);
  }

  async cancel(
    user: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<TransferDetailDto> {
    const current = await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      const saved = await tx.stockTransfer.update({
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
    return this.findById(scope, id);
  }

  /** Drafts only (Laravel destroy); approved transfers are history. */
  async remove(scope: BranchScope, id: string): Promise<void> {
    const current = await this.load(scope, id);
    await this.prisma.$transaction(async (tx) => {
      await this.assertDraft(tx, current);
      await tx.stockTransfer.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.StockTransfer,
          entityId: id,
          entityLabel: current.number,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
  }

  /** The lines of a draft, checked against the sending branch's stock now. */
  private async plan(
    from: { id: string; code: string },
    dto: CreateTransferDto,
  ): Promise<PlannedItem[]> {
    const lines: Line[] = dto.items.map((item, index) => {
      const label = `Item ${index + 1}`;
      if (item.serialUnitId !== undefined && item.serial !== undefined) {
        throw new BadRequestException(
          `${label}: give serialUnitId or serial, not both.`,
        );
      }
      if (item.serialUnitId !== undefined || item.serial !== undefined) {
        if (item.quantity !== undefined && item.quantity !== 1) {
          throw new BadRequestException(`${label}: a serial unit is one unit.`);
        }
        return {
          label,
          byUnit: true,
          serialUnitId: item.serialUnitId,
          serial:
            item.serial === undefined
              ? undefined
              : this.support.serial(item.serial, label),
          variantId: item.variantId,
          quantity: 1,
        };
      }
      if (!item.variantId || item.quantity === undefined) {
        throw new BadRequestException(
          `${label}: give a serial unit (serialUnitId or serial), or variantId with quantity.`,
        );
      }
      return {
        label,
        byUnit: false,
        variantId: item.variantId,
        quantity: item.quantity,
      };
    });

    const units = await this.support.units(
      lines.flatMap((l) => (l.serialUnitId ? [l.serialUnitId] : [])),
      lines.flatMap((l) => (l.serial ? [l.serial] : [])),
    );
    const seenUnits = new Set<string>();
    const resolved = lines.map((line) => {
      if (!line.byUnit)
        return { ...line, variantId: line.variantId!, unit: null };
      const unit = line.serialUnitId
        ? units.byId.get(line.serialUnitId)
        : units.bySerial.get(line.serial!);
      if (!unit) {
        throw new BadRequestException(
          `${line.label}: serial ${line.serial ?? line.serialUnitId} not found.`,
        );
      }
      if (line.variantId && line.variantId !== unit.variantId) {
        throw new BadRequestException(
          `${line.label}: serial ${unit.serial} is not a unit of that variant.`,
        );
      }
      if (unit.status !== SerialStatus.IN_STOCK || unit.branchId !== from.id) {
        const state =
          unit.status === SerialStatus.IN_STOCK
            ? ''
            : ` (${STATUS_WORDS[unit.status]})`;
        throw new BadRequestException(
          `${line.label}: serial ${unit.serial} is not in stock at ${from.code}${state}.`,
        );
      }
      if (seenUnits.has(unit.id)) {
        throw new BadRequestException(
          `${line.label}: serial ${unit.serial} is listed twice.`,
        );
      }
      seenUnits.add(unit.id);
      return { ...line, variantId: unit.variantId, unit };
    });

    const variants = await this.support.variants(
      resolved.map((l) => ({ variantId: l.variantId, label: l.label })),
    );
    const wanted = new Map<string, number>();
    for (const line of resolved) {
      if (line.unit) continue;
      const variant = variants.get(line.variantId)!;
      if (variant.tracking === TrackingMode.SERIAL) {
        throw new BadRequestException(
          `${line.label}: ${variant.sku} is tracked by serial number; list its units.`,
        );
      }
      if (wanted.has(variant.id)) {
        throw new BadRequestException(
          `${line.label}: ${variant.sku} is listed twice.`,
        );
      }
      wanted.set(variant.id, line.quantity);
    }
    await this.support.checkCounts(from, wanted, variants);
    return resolved.map((line) => ({
      variantId: line.variantId,
      serialUnitId: line.unit?.id ?? null,
      quantity: line.quantity,
    }));
  }

  private async assertDraft(
    tx: Prisma.TransactionClient,
    current: { id: string; number: string },
  ): Promise<void> {
    const status = await this.support.lockStatus(
      tx,
      'stock_transfers',
      current.id,
    );
    if (status === null)
      throw new NotFoundException('Stock transfer not found.');
    if (status !== ApprovalStatus.DRAFT) {
      throw new BadRequestException(
        `Transfer ${current.number} is ${STATUS_TEXT[status]}; only a draft can be changed.`,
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
        entityType: AuditEntity.StockTransfer,
        entityId: after.id,
        entityLabel: after.number,
        action: AuditAction.UPDATED,
        before: snapshot(before),
        after: snapshot(after),
      },
      tx,
    );
  }

  /** The transfer, if the user works in either branch; else 404. */
  private async load(scope: BranchScope, id: string): Promise<DetailRow> {
    const row = await this.prisma.stockTransfer.findUnique({
      where: { id },
      include: detailInclude,
    });
    if (
      !row ||
      !(scope.canAccess(row.fromBranchId) || scope.canAccess(row.toBranchId))
    ) {
      throw new NotFoundException('Stock transfer not found.');
    }
    return row;
  }
}

function toDto(row: ListRow | DetailRow): Plain<TransferDto> {
  return {
    id: row.id,
    number: row.number,
    date: toCalendarDate(row.date),
    status: row.status,
    note: row.note,
    fromBranch: row.fromBranch,
    toBranch: row.toBranch,
    itemCount: row.items.length,
    units: row.items.reduce((sum, item) => sum + item.quantity, 0),
    handedOverBy: row.handedOverBy,
    receivedBy: row.receivedBy,
    createdBy: row.createdBy,
    approvedBy: row.approvedBy,
    approvedAt: row.approvedAt,
    cancelledBy: row.cancelledBy,
    cancelledAt: row.cancelledAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toDetail(row: DetailRow): TransferDetailDto {
  return {
    ...toDto(row),
    items: row.items.map((item) => ({
      id: item.id,
      variant: toStockVariant(item.variant),
      serialUnit: item.serialUnit,
      quantity: item.quantity,
    })),
  };
}

function snapshot(row: DetailRow): AuditSnapshot {
  return {
    number: row.number,
    date: toCalendarDate(row.date),
    status: row.status,
    from: row.fromBranch.code,
    to: row.toBranch.code,
    note: row.note,
    handedOverBy: row.handedOverBy?.name ?? null,
    receivedBy: row.receivedBy?.name ?? null,
    items: row.items.map((item) =>
      item.serialUnit
        ? `${item.variant.sku} #${item.serialUnit.serial}`
        : `${item.quantity} x ${item.variant.sku}`,
    ),
  };
}
