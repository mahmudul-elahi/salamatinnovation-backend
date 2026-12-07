import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  type Prisma,
  SaleItemKind,
  SerialStatus,
} from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { toCalendarDate } from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import {
  contactRefSelect,
  userRefSelect,
} from '../../accounting/dto/common.dto.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import {
  stockVariantSelect,
  toStockVariant,
} from '../../inventory/dto/common.dto.js';
import {
  normalizeSerial,
  STATUS_WORDS,
} from '../../inventory/ledger/serials.js';
import type {
  CreateWarrantyClaimDto,
  DecideDto,
  ReviewQueryDto,
  WarrantyCheckDto,
  WarrantyClaimDto,
  WarrantyClaimListDto,
} from '../dto/after-sales.dto.js';

const unitSelect = {
  id: true,
  serial: true,
  status: true,
  variant: { select: stockVariantSelect },
} satisfies Prisma.SerialUnitSelect;

const saleSelect = {
  id: true,
  number: true,
  date: true,
  customer: { select: contactRefSelect },
} satisfies Prisma.SaleSelect;

const include = {
  serialUnit: { select: unitSelect },
  saleItem: { select: { sale: { select: saleSelect } } },
  createdBy: { select: userRefSelect },
} satisfies Prisma.WarrantyClaimInclude;

type Row = Prisma.WarrantyClaimGetPayload<{ include: typeof include }>;

const ALREADY = 'A warranty claim was already made for this unit.';

/**
 * Warranty claims by serial number, for units sold anywhere in the company
 * (customers go to any branch). One claim per sale of a unit, whatever its
 * status, as in Laravel.
 */
@Injectable()
export class WarrantyClaimsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounting: AccountingSupport,
  ) {}

  async list(query: ReviewQueryDto): Promise<WarrantyClaimListDto> {
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.WarrantyClaimWhereInput = {
      status: query.status,
      ...(search && {
        OR: [
          { serialUnit: { serial: contains } },
          { saleItem: { sale: { number: contains } } },
          { saleItem: { sale: { customer: { name: contains } } } },
          { saleItem: { sale: { customer: { phone: { contains: search } } } } },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.warrantyClaim.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.warrantyClaim.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async check(serial: string): Promise<WarrantyCheckDto> {
    const { unit, item, warrantyUntil, isWithinWarranty, problem } =
      await this.look(serial);
    return {
      serial: { id: unit.id, serial: unit.serial, status: unit.status },
      variant: toStockVariant(unit.variant),
      sale: item && { id: item.sale.id, number: item.sale.number },
      soldOn: item && toCalendarDate(item.sale.date),
      customer: item?.sale.customer ?? null,
      warrantyUntil: warrantyUntil && toCalendarDate(warrantyUntil),
      isWithinWarranty,
      problem,
    };
  }

  async create(
    user: AuthenticatedUser,
    dto: CreateWarrantyClaimDto,
  ): Promise<WarrantyClaimDto> {
    const { unit, item, warrantyUntil, isWithinWarranty, problem } =
      await this.look(dto.serial);
    if (problem) throw new ConflictException(problem);
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const saved = await tx.warrantyClaim.create({
          data: {
            serialUnitId: unit.id,
            saleItemId: item?.id ?? null,
            reason: dto.reason,
            warrantyUntil,
            isWithinWarranty,
            createdById: user.id,
          },
          include,
        });
        await this.record(tx, AuditAction.CREATED, null, saved);
        return saved;
      });
      return toDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(ALREADY);
      throw err;
    }
  }

  async decide(id: string, dto: DecideDto): Promise<WarrantyClaimDto> {
    const before = await this.prisma.warrantyClaim.findUnique({
      where: { id },
      include,
    });
    if (!before) throw new NotFoundException('Warranty claim not found.');
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.warrantyClaim.update({
        where: { id },
        data: dto,
        include,
      });
      await this.record(tx, AuditAction.UPDATED, before, saved);
      return saved;
    });
    return toDto(row);
  }

  /** The unit, the sale it is on now, and whether it can be claimed. */
  private async look(serial: string) {
    const unit = await this.prisma.serialUnit.findUnique({
      where: { serial: normalizeSerial(serial) },
      select: {
        ...unitSelect,
        warrantyClaims: { select: { saleItemId: true } },
      },
    });
    if (!unit) throw new NotFoundException('This serial number is not known.');
    const items = await this.prisma.saleItem.findMany({
      where: {
        serialUnitId: unit.id,
        kind: { not: SaleItemKind.TRADE_IN },
        sale: { deletedAt: null },
      },
      select: {
        id: true,
        returnedQty: true,
        warrantyUntil: true,
        sale: { select: saleSelect },
      },
      orderBy: [{ sale: { date: 'desc' } }, { sale: { numberValue: 'desc' } }],
      take: 1,
    });
    const [last] = items;
    // Returned or traded in: no longer the customer's to claim.
    const item =
      last && last.returnedQty === 0 && unit.status === SerialStatus.SOLD
        ? last
        : null;
    const today = await this.accounting.today();
    const warrantyUntil = item?.warrantyUntil ?? null;
    let problem: string | null = null;
    if (last?.returnedQty) {
      problem = `This unit was returned (${last.sale.number}); it cannot be claimed.`;
    } else if (unit.status !== SerialStatus.SOLD) {
      problem = `This unit is ${STATUS_WORDS[unit.status]}, not with a customer.`;
    } else if (
      unit.warrantyClaims.some((c) => c.saleItemId === (item?.id ?? null))
    ) {
      problem = ALREADY;
    }
    return {
      unit,
      item,
      warrantyUntil,
      isWithinWarranty: warrantyUntil !== null && today <= warrantyUntil,
      problem,
    };
  }

  private async record(
    tx: Prisma.TransactionClient,
    action: AuditAction,
    before: Row | null,
    after: Row,
  ): Promise<void> {
    await this.audit.record(
      {
        entityType: AuditEntity.WarrantyClaim,
        entityId: after.id,
        entityLabel: after.serialUnit.serial,
        action,
        ...(before && { before: snapshot(before) }),
        after: snapshot(after),
      },
      tx,
    );
  }
}

const snapshot = (row: Row) => ({
  serial: row.serialUnit.serial,
  sale: row.saleItem?.sale.number ?? null,
  reason: row.reason,
  warrantyUntil: row.warrantyUntil && toCalendarDate(row.warrantyUntil),
  isWithinWarranty: row.isWithinWarranty,
  status: row.status,
  adminNote: row.adminNote,
});

function toDto(row: Row): WarrantyClaimDto {
  const { variant, ...serial } = row.serialUnit;
  const sale = row.saleItem?.sale;
  return {
    id: row.id,
    serial,
    variant: toStockVariant(variant),
    sale: sale ? { id: sale.id, number: sale.number } : null,
    customer: sale?.customer ?? null,
    reason: row.reason,
    warrantyUntil: row.warrantyUntil && toCalendarDate(row.warrantyUntil),
    isWithinWarranty: row.isWithinWarranty,
    status: row.status,
    adminNote: row.adminNote,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
