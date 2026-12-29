import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type Prisma,
  SerialEventType,
  SerialStatus,
} from '@prisma/client';
import { isUUID } from 'class-validator';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { moneyText } from '../../../common/validation/money.js';
import type { Plain } from '../../../common/types/plain.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import {
  branchRefSelect,
  costText,
  stockVariantSelect,
  toStockVariant,
  userRefSelect,
} from '../dto/common.dto.js';
import type {
  GenerateSerialsDto,
  GeneratedSerialDto,
  SerialDetailDto,
  SerialEventDetailsDto,
  SerialEventDto,
  SerialEventRowDto,
  SerialEventsQueryDto,
  SerialLabelDto,
  SerialListQueryDto,
  SerialUnitDto,
} from '../dto/serial.dto.js';
import { generateSerials } from '../ledger/generate.js';
import { normalizeSerial } from '../ledger/serials.js';
import {
  type EventDeal,
  NO_DEAL,
  SerialParties,
  type UnitDeal,
} from './serial-parties.js';
import { StockSupport } from './stock-support.js';

/** What the QR code on a serial label opens (as Laravel's label did). */
export const SERIAL_VERIFY_URL =
  'https://www.salamatinnovation.com/product/verify?serial_number=';

const variantSelect = {
  ...stockVariantSelect,
  product: {
    select: { ...stockVariantSelect.product.select, thumbnailFileId: true },
  },
} as const;

const unitInclude = {
  variant: { select: variantSelect },
  branch: { select: branchRefSelect },
  generatedBy: { select: userRefSelect },
} satisfies Prisma.SerialUnitInclude;

const eventInclude = {
  fromBranch: { select: branchRefSelect },
  toBranch: { select: branchRefSelect },
  createdBy: { select: userRefSelect },
} satisfies Prisma.SerialEventInclude;

type UnitRow = Prisma.SerialUnitGetPayload<{ include: typeof unitInclude }>;
type EventRow = Prisma.SerialEventGetPayload<{ include: typeof eventInclude }>;

/**
 * Serial and IMEI units: where each one is and what happened to it
 * (Laravel product-serial-history), its own MRP, and labels printed before
 * the goods arrive (Laravel product-barcode-generate for serials,
 * barcode-generates, product-print-barcodes).
 */
@Injectable()
export class SerialsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly support: StockSupport,
    private readonly parties: SerialParties,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    user: AuthenticatedUser,
    scope: BranchScope,
    query: SerialListQueryDto,
  ): Promise<PaginatedResult<SerialUnitDto>> {
    if (query.branchId && !scope.canAccess(query.branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    const search = query.search?.trim();
    const where: Prisma.SerialUnitWhereInput = {
      ...(query.branchId ? { branchId: query.branchId } : scope.where()),
      variantId: query.variantId,
      ...(query.productId && { variant: { productId: query.productId } }),
      status: query.status,
      ...(query.isPrinted !== undefined && {
        printCount: query.isPrinted ? { gt: 0 } : 0,
      }),
      createdAt: {
        gte: query.from ? new Date(query.from) : undefined,
        lte: query.to ? new Date(query.to) : undefined,
      },
      ...(search && { serial: { contains: normalizeSerial(search) } }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const sortBy = query.sortBy ?? 'updatedAt';
    const [rows, total] = await Promise.all([
      this.prisma.serialUnit.findMany({
        where,
        include: unitInclude,
        orderBy: [
          sortBy === 'lastPrintedAt'
            ? { lastPrintedAt: { sort: order, nulls: 'last' } }
            : { [sortBy]: order },
          { serial: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.serialUnit.count({ where }),
    ]);
    return createPaginatedResult(
      await this.toUnits(user, rows),
      total,
      query.page,
      query.limit,
    );
  }

  /** A unit by id or serial number, with its whole history. */
  async findOne(
    user: AuthenticatedUser,
    scope: BranchScope,
    idOrSerial: string,
  ): Promise<SerialDetailDto> {
    const row = await this.load(scope, idOrSerial);
    const events = await this.prisma.serialEvent.findMany({
      where: { serialUnitId: row.id },
      include: eventInclude,
      orderBy: { seq: 'asc' },
    });
    const [[unit], deals] = await Promise.all([
      this.toUnits(user, [row]),
      this.parties.ofEvents(user, events),
    ]);
    return {
      ...unit!,
      events: events.map((event) => toEvent(event, deals.get(event.id))),
    };
  }

  /** Every unit's history, newest first (the barcode history screen). */
  async events(
    user: AuthenticatedUser,
    scope: BranchScope,
    query: SerialEventsQueryDto,
  ): Promise<PaginatedResult<SerialEventRowDto>> {
    if (query.branchId && !scope.canAccess(query.branchId)) {
      throw new ForbiddenException('You do not work in this branch.');
    }
    const branch = query.branchId
      ? { branchId: query.branchId }
      : scope.where();
    const branchFilter =
      branch.branchId === undefined
        ? undefined
        : [{ fromBranchId: branch.branchId }, { toBranchId: branch.branchId }];
    const search = query.search?.trim();
    const where: Prisma.SerialEventWhereInput = {
      type: query.type,
      ...(branchFilter && { OR: branchFilter }),
      createdAt: {
        gte: query.from ? new Date(query.from) : undefined,
        lte: query.to ? new Date(query.to) : undefined,
      },
      serialUnit: {
        variantId: query.variantId,
        ...(query.productId && { variant: { productId: query.productId } }),
        ...(search && { serial: { contains: normalizeSerial(search) } }),
      },
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.serialEvent.findMany({
        where,
        include: {
          ...eventInclude,
          serialUnit: {
            select: {
              id: true,
              serial: true,
              variant: { select: variantSelect },
            },
          },
        },
        orderBy: { seq: order },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.serialEvent.count({ where }),
    ]);
    const deals = await this.parties.ofEvents(user, rows);
    return createPaginatedResult(
      rows.map((row) => ({
        ...toEvent(row, deals.get(row.id)),
        productImageUrl: this.images.url(
          row.serialUnit.variant.product.thumbnailFileId,
        ),
        serialUnitId: row.serialUnit.id,
        serial: row.serialUnit.serial,
        variant: toStockVariant(row.serialUnit.variant),
      })),
      total,
      query.page,
      query.limit,
    );
  }

  /** Sets a unit's own MRP (null: the variant's), recorded in its history. */
  async updateMrp(
    user: AuthenticatedUser,
    scope: BranchScope,
    idOrSerial: string,
    mrp: string | null,
  ): Promise<SerialDetailDto> {
    const row = await this.load(scope, idOrSerial);
    await this.prisma.$transaction((tx) =>
      this.setMrp(
        tx,
        [row.id],
        mrp === null ? null : new Decimal(mrp),
        user.id,
      ),
    );
    return this.findOne(user, scope, row.id);
  }

  /** Labels printed before the goods arrive, at the selected branch. */
  async generate(
    user: AuthenticatedUser,
    scope: BranchScope,
    dto: GenerateSerialsDto,
  ): Promise<GeneratedSerialDto[]> {
    if ((dto.serials === undefined) === (dto.count === undefined)) {
      throw new BadRequestException('Give serials or count (one of them).');
    }
    const branch = await this.support.ownBranch(scope, undefined, 'selected');
    const serials = dto.serials?.map((serial, index) =>
      this.support.serial(serial, `Serial ${index + 1}`),
    );
    try {
      return await this.prisma.$transaction((tx) =>
        generateSerials(tx, {
          variantId: dto.variantId,
          branchId: branch.id,
          serials,
          count: dto.count,
          mrp: dto.mrp === undefined ? null : new Decimal(dto.mrp),
          userId: user.id,
        }),
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(
          'A serial number was just recorded by someone else; try again.',
        );
      }
      throw err;
    }
  }

  /** A label never received (Laravel DELETE product/barcodes/{barcode}). */
  async remove(scope: BranchScope, idOrSerial: string): Promise<void> {
    const row = await this.load(scope, idOrSerial);
    try {
      await this.prisma.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw<{ status: SerialStatus }[]>`
          SELECT "status" FROM "serial_units" WHERE "id" = ${row.id} FOR UPDATE`;
        if (!locked) throw new NotFoundException('Serial number not found.');
        if (locked.status !== SerialStatus.GENERATED) {
          throw new BadRequestException(
            `Serial ${row.serial} has been received; only labels never received can be deleted.`,
          );
        }
        if (await tx.stockMovement.count({ where: { serialUnitId: row.id } })) {
          throw new BadRequestException(
            `Serial ${row.serial} has stock history and cannot be deleted.`,
          );
        }
        await tx.serialUnit.delete({ where: { id: row.id } });
        await this.audit.record(
          {
            entityType: AuditEntity.SerialUnit,
            entityId: row.id,
            entityLabel: row.serial,
            action: AuditAction.DELETED,
            before: {
              serial: row.serial,
              variant: row.variant.sku,
              status: row.status,
              mrp: moneyText(row.mrp),
            },
          },
          tx,
        );
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          `Serial ${row.serial} is on a stock document; remove it from there first.`,
        );
      }
      throw err;
    }
  }

  /** Refuses units the user may not see (their branch is not theirs). */
  async checkAccess(scope: BranchScope, ids: string[]): Promise<void> {
    const rows = await this.prisma.serialUnit.findMany({
      where: { id: { in: ids } },
      select: { id: true, branchId: true },
    });
    const found = new Map(rows.map((r) => [r.id, r.branchId]));
    for (const [index, id] of ids.entries()) {
      const branchId = found.get(id);
      if (branchId === undefined || (branchId && !scope.canAccess(branchId))) {
        throw new BadRequestException(
          `Label ${index + 1}: serial unit ${id} not found.`,
        );
      }
    }
  }

  /**
   * Records a print run: the MRP when one is given (with an MRP_CHANGED
   * event for each unit it changes), then a PRINTED event per unit.
   */
  async recordPrint(
    ids: string[],
    userId: string,
    mrp: Decimal | null,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      if (mrp) await this.setMrp(tx, ids, mrp, userId);
      const now = new Date();
      await tx.serialUnit.updateMany({
        where: { id: { in: ids } },
        data: { printCount: { increment: 1 }, lastPrintedAt: now },
      });
      const units = await tx.serialUnit.findMany({
        where: { id: { in: ids } },
        select: { id: true, branchId: true },
      });
      await tx.serialEvent.createMany({
        data: units.map((unit) => ({
          serialUnitId: unit.id,
          type: SerialEventType.PRINTED,
          toBranchId: unit.branchId,
          createdById: userId,
        })),
      });
    });
  }

  /** What each label shows, in the order asked. */
  async labels(ids: string[]): Promise<SerialLabelDto[]> {
    const rows = await this.prisma.serialUnit.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        serial: true,
        mrp: true,
        variant: {
          select: {
            sku: true,
            name: true,
            price: { select: { maxRetailPrice: true } },
            product: { select: { name: true, warrantyDays: true } },
          },
        },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    return ids.map((id, index) => {
      const row = byId.get(id);
      if (!row) {
        throw new BadRequestException(
          `Label ${index + 1}: serial unit ${id} not found.`,
        );
      }
      const days = row.variant.product.warrantyDays;
      return {
        serialUnitId: row.id,
        serial: row.serial,
        productName: row.variant.product.name,
        variantName: row.variant.name,
        sku: row.variant.sku,
        mrp: moneyText(row.mrp ?? row.variant.price?.maxRetailPrice),
        warrantyMonths:
          days && days > 0 ? Math.max(1, Math.round(days / 30)) : null,
        verifyUrl: SERIAL_VERIFY_URL + encodeURIComponent(row.serial),
      };
    });
  }

  private async setMrp(
    tx: Prisma.TransactionClient,
    ids: string[],
    mrp: Decimal | null,
    userId: string,
  ): Promise<void> {
    const units = await tx.serialUnit.findMany({
      where: { id: { in: ids } },
      select: { id: true, serial: true, mrp: true, branchId: true },
      orderBy: { serial: 'asc' },
    });
    for (const unit of units) {
      const before =
        unit.mrp === null ? null : new Decimal(unit.mrp.toString());
      const same =
        before === null ? mrp === null : mrp !== null && before.eq(mrp);
      if (same) continue;
      await tx.serialUnit.update({
        where: { id: unit.id },
        data: { mrp: mrp?.toFixed(4) ?? null },
      });
      const change = { from: moneyText(before), to: moneyText(mrp) };
      await tx.serialEvent.create({
        data: {
          serialUnitId: unit.id,
          type: SerialEventType.MRP_CHANGED,
          toBranchId: unit.branchId,
          details: { mrp: change },
          createdById: userId,
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.SerialUnit,
          entityId: unit.id,
          entityLabel: unit.serial,
          action: AuditAction.UPDATED,
          before: { mrp: change.from },
          after: { mrp: change.to },
          actorId: userId,
        },
        tx,
      );
    }
  }

  private async toUnits(
    user: AuthenticatedUser,
    rows: UnitRow[],
  ): Promise<Plain<SerialUnitDto>[]> {
    const costs = this.support.costsVisible(user);
    const deals = await this.parties.ofUnits(user, rows);
    return rows.map((row) => ({
      ...toUnit(row, costs, deals.get(row.id)!),
      productImageUrl: this.images.url(row.variant.product.thumbnailFileId),
    }));
  }

  /** A unit by id or serial number in a branch the user works in; else 404. */
  private async load(scope: BranchScope, idOrSerial: string): Promise<UnitRow> {
    const row = await this.prisma.serialUnit.findUnique({
      where: isUUID(idOrSerial)
        ? { id: idOrSerial }
        : { serial: normalizeSerial(idOrSerial) },
      include: unitInclude,
    });
    if (!row || (row.branchId && !scope.canAccess(row.branchId))) {
      throw new NotFoundException('Serial number not found.');
    }
    return row;
  }
}

function toUnit(
  row: UnitRow,
  costs: boolean,
  deal: UnitDeal,
): Omit<Plain<SerialUnitDto>, 'productImageUrl'> {
  return {
    id: row.id,
    serial: row.serial,
    variant: toStockVariant(row.variant),
    branch: row.branch,
    status: row.status,
    unitCost: costs ? costText(row.unitCost) : null,
    mrp: moneyText(row.mrp),
    ...deal,
    printCount: row.printCount,
    lastPrintedAt: row.lastPrintedAt,
    generatedBy: row.generatedBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toEvent(
  row: EventRow,
  deal: EventDeal = NO_DEAL,
): Plain<SerialEventDto> {
  return {
    id: row.id,
    type: row.type,
    fromBranch: row.fromBranch,
    toBranch: row.toBranch,
    sourceType: row.sourceType,
    sourceId: row.sourceId,
    details: (row.details ?? {}) as SerialEventDetailsDto,
    ...deal,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}
