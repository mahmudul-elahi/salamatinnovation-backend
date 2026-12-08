import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import type { Plain } from '../../common/types/plain.js';
import { normalizePhone } from '../../common/validation/phone.js';
import { PrismaService } from '../../database/prisma.service.js';
import { userRefSelect } from '../accounting/dto/common.dto.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  CreateTelesaleDto,
  NumberCheckDto,
  TelesaleDto,
  TelesaleQueryDto,
  UpdateTelesaleDto,
} from './telesales.dto.js';

const include = {
  product: { select: { id: true, name: true } },
  result: { select: { id: true, name: true, color: true } },
  salesman: { select: userRefSelect },
  createdBy: { select: userRefSelect },
} as const;
type Row = Prisma.TelesaleGetPayload<{ include: typeof include }>;

/** Calls of the telesales team. */
@Injectable()
export class TelesalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: TelesaleQueryDto): Promise<PaginatedResult<TelesaleDto>> {
    const { from, to } = AccountingSupport.period(query);
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.TelesaleWhereInput = {
      deletedAt: null,
      date: { gte: from ?? undefined, lte: to ?? undefined },
      resultId: query.resultIds && { in: query.resultIds },
      salesmanId: query.salesmanIds && { in: query.salesmanIds },
      media: query.media && { equals: query.media, mode: 'insensitive' },
      isExistingCustomer:
        query.customerType && query.customerType === 'existing',
      OR: search
        ? [
            { customerName: like },
            {
              customerPhone: { contains: normalizePhone(search) ?? search },
            },
            { customProduct: like },
            { product: { name: like } },
            { note: like },
          ]
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.telesale.findMany({
        where,
        include,
        orderBy: [{ date: 'desc' }, { createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.telesale.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<TelesaleDto> {
    return toDto(await this.load(id));
  }

  /** Whose number it is: a contact's first or second one. */
  async checkNumber(phone: string): Promise<NumberCheckDto> {
    const customer = await this.contact(phone);
    return { phone, exists: customer !== null, customer };
  }

  async create(
    userId: string,
    dto: Plain<CreateTelesaleDto>,
  ): Promise<TelesaleDto> {
    await this.checkRefs(dto);
    const contact = await this.contact(dto.customerPhone);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.telesale.create({
        data: {
          ...dto,
          date: fromCalendarDate(dto.date),
          customProduct: dto.productId ? null : dto.customProduct,
          customerName: dto.customerName ?? contact?.name,
          address: dto.address ?? contact?.address,
          contactId: contact?.id,
          isExistingCustomer: contact !== null,
          createdById: userId,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, row);
      return toDto(row);
    });
  }

  async update(
    id: string,
    dto: Plain<UpdateTelesaleDto>,
  ): Promise<TelesaleDto> {
    const current = await this.load(id);
    await this.checkRefs(dto, current);
    const isNewNumber =
      dto.customerPhone !== undefined &&
      dto.customerPhone !== current.customerPhone;
    const contact = isNewNumber
      ? await this.contact(dto.customerPhone!)
      : undefined;
    const productId =
      dto.productId === undefined ? current.productId : dto.productId;
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.telesale.update({
        where: { id },
        data: {
          ...dto,
          date: dto.date && fromCalendarDate(dto.date),
          customProduct: productId ? null : dto.customProduct,
          ...(contact !== undefined && {
            contactId: contact?.id ?? null,
            isExistingCustomer: contact !== null,
          }),
          ...(contact && {
            customerName:
              (dto.customerName === undefined
                ? current.customerName
                : dto.customerName) ?? contact.name,
            address:
              (dto.address === undefined ? current.address : dto.address) ??
              contact.address,
          }),
        },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, row);
      return toDto(row);
    });
  }

  async remove(id: string): Promise<void> {
    const row = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.telesale.update({
        where: { id },
        data: { deletedAt: new Date() },
      });
      await this.record(tx, AuditAction.DELETED, row, null);
    });
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.telesale.findFirst({
      where: { id, deletedAt: null },
      include,
    });
    if (!row) throw new NotFoundException('Call not found.');
    return row;
  }

  private async contact(phone: string) {
    const rows = await this.prisma.contact.findMany({
      where: { deletedAt: null, OR: [{ phone }, { secondaryPhone: phone }] },
      select: { id: true, name: true, phone: true, address: true },
      orderBy: { createdAt: 'asc' },
    });
    return rows.find((c) => c.phone === phone) ?? rows[0] ?? null;
  }

  /** What is picked anew must be in use. */
  private async checkRefs(
    dto: Plain<UpdateTelesaleDto>,
    current?: Row,
  ): Promise<void> {
    const fresh = (key: 'productId' | 'resultId' | 'salesmanId') =>
      dto[key] && dto[key] !== current?.[key] ? dto[key] : null;
    const [productId, resultId, salesmanId] = [
      fresh('productId'),
      fresh('resultId'),
      fresh('salesmanId'),
    ];
    const [product, result, salesman] = await Promise.all([
      productId &&
        this.prisma.product.count({
          where: { id: productId, deletedAt: null },
        }),
      resultId &&
        this.prisma.telesaleResult.count({
          where: { id: resultId, isActive: true },
        }),
      salesmanId &&
        this.prisma.user.count({ where: { id: salesmanId, isActive: true } }),
    ]);
    const problems = [
      product === 0 && 'productId: no such product.',
      result === 0 && 'resultId: no such result in use.',
      salesman === 0 && 'salesmanId: no such active user.',
    ].filter((p) => p !== false);
    if (problems.length > 0) throw new BadRequestException(problems);
  }

  private async record(
    tx: Prisma.TransactionClient,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.Telesale,
        entityId: row.id,
        entityLabel: [row.customerName, row.customerPhone]
          .filter(Boolean)
          .join(' '),
        action,
        before: before ? snapshot(before) : undefined,
        after: after ? snapshot(after) : undefined,
      },
      tx,
    );
  }
}

const snapshot = (row: Row) => ({
  date: toCalendarDate(row.date),
  customerName: row.customerName,
  customerPhone: row.customerPhone,
  address: row.address,
  product: row.product?.name ?? row.customProduct,
  media: row.media,
  note: row.note,
  result: row.result?.name ?? null,
  salesman: row.salesman?.name ?? null,
});

const toDto = (row: Row): TelesaleDto => ({
  id: row.id,
  date: toCalendarDate(row.date),
  contactId: row.contactId,
  isExistingCustomer: row.isExistingCustomer,
  customerName: row.customerName,
  customerPhone: row.customerPhone,
  address: row.address,
  product: row.product,
  customProduct: row.customProduct,
  media: row.media,
  note: row.note,
  result: row.result,
  salesman: row.salesman,
  createdBy: row.createdBy,
  createdAt: row.createdAt,
});
