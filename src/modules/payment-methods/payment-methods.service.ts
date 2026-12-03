import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  Prisma,
  PaymentMethodType,
  UserKind,
} from '@prisma/client';
import { toOrderBy } from '../../common/pagination/order-by.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import {
  PAYMENT_METHOD_SORT_FIELDS,
  type CreatePaymentMethodDto,
  type PaymentMethodDto,
  type PaymentMethodListQueryDto,
  type UpdatePaymentMethodDto,
} from './dto/payment-method.dto.js';

/** Payment method logos are small: they sit next to a name in a list. */
const LOGO_MAX_EDGE = 256;

const include = {
  director: { select: { id: true, name: true } },
  branches: {
    select: { branch: { select: { id: true, name: true, code: true } } },
    orderBy: { branch: { code: 'asc' } },
  },
} satisfies Prisma.PaymentMethodInclude;

type Row = Prisma.PaymentMethodGetPayload<{ include: typeof include }>;

/**
 * Where a payment goes: cash, a bank account, a bKash number… Each may
 * belong to a director, whose share it is booked to (steps 15-16), and may
 * be limited to some branches.
 */
@Injectable()
export class PaymentMethodsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  async list(
    query: PaymentMethodListQueryDto,
  ): Promise<PaginatedResult<PaymentMethodDto>> {
    const search = query.search?.trim();
    const where: Prisma.PaymentMethodWhereInput = {
      type: query.type,
      isActive: query.isActive,
      directorId: query.directorId,
      // Both are OR lists, so they go side by side under AND.
      AND: [
        query.branchId ? usableIn(query.branchId) : {},
        search
          ? {
              OR: [
                { name: { contains: search, mode: 'insensitive' } },
                { accountNo: { contains: search } },
                {
                  director: {
                    name: { contains: search, mode: 'insensitive' },
                  },
                },
              ],
            }
          : {},
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.paymentMethod.findMany({
        where,
        include,
        // Cash first, as in Laravel, then by name.
        orderBy: query.sortBy
          ? toOrderBy(query, PAYMENT_METHOD_SORT_FIELDS, 'name')
          : [{ type: 'asc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.paymentMethod.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => this.toDto(row)),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<PaymentMethodDto> {
    return this.toDto(await this.load(id));
  }

  async create(dto: CreatePaymentMethodDto): Promise<PaymentMethodDto> {
    await this.checkReferences(dto);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.paymentMethod.create({
          data: {
            name: dto.name,
            type: dto.type,
            accountNo: dto.accountNo || null,
            directorId: dto.directorId ?? null,
            isActive: dto.isActive ?? true,
            branches: {
              create: (dto.branchIds ?? []).map((branchId) => ({ branchId })),
            },
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.PaymentMethod,
            entityId: created.id,
            entityLabel: created.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    return this.toDto(row);
  }

  async update(
    id: string,
    dto: UpdatePaymentMethodDto,
  ): Promise<PaymentMethodDto> {
    const current = await this.load(id);
    await this.checkReferences(dto);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        if (dto.branchIds) {
          await tx.paymentMethodBranch.deleteMany({
            where: { paymentMethodId: id },
          });
          await tx.paymentMethodBranch.createMany({
            data: dto.branchIds.map((branchId) => ({
              paymentMethodId: id,
              branchId,
            })),
          });
        }
        const updated = await tx.paymentMethod.update({
          where: { id },
          data: {
            name: dto.name,
            type: dto.type,
            accountNo:
              dto.accountNo === undefined ? undefined : dto.accountNo || null,
            directorId: dto.directorId,
            isActive: dto.isActive,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.PaymentMethod,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(updated),
          },
          tx,
        );
        return updated;
      }),
    );
    return this.toDto(row);
  }

  /**
   * Deletes it. Once payments use it (steps 15-18) the database refuses,
   * and it can only be deactivated.
   */
  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.paymentMethod.delete({ where: { id } });
        await this.audit.record(
          {
            entityType: AuditEntity.PaymentMethod,
            entityId: id,
            entityLabel: current.name,
            action: AuditAction.DELETED,
            before: snapshot(current),
          },
          tx,
        );
      });
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        (err.code === 'P2003' || err.code === 'P2014')
      ) {
        throw new ConflictException(
          'Payments use this method; deactivate it instead.',
        );
      }
      throw err;
    }
    await this.images.delete(current.logoFileId);
  }

  async setLogo(id: string, file: Buffer | null): Promise<PaymentMethodDto> {
    const current = await this.load(id);
    const logoFileId = file
      ? await this.images.store(file, LOGO_MAX_EDGE, 'Logo')
      : null;
    let row: Row;
    try {
      row = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.paymentMethod.update({
          where: { id },
          data: { logoFileId },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.PaymentMethod,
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

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.paymentMethod.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Payment method not found.');
    return row;
  }

  /** The director is a director's account, and the branches exist. */
  private async checkReferences(dto: UpdatePaymentMethodDto): Promise<void> {
    if (dto.directorId) {
      const director = await this.prisma.user.findFirst({
        where: { id: dto.directorId, kind: UserKind.DIRECTOR, deletedAt: null },
        select: { id: true },
      });
      if (!director) {
        throw new BadRequestException(
          'Director not found: directorId must be the account of a director.',
        );
      }
    }
    if (dto.branchIds?.length) {
      const found = await this.prisma.branch.count({
        where: { id: { in: dto.branchIds } },
      });
      if (found !== dto.branchIds.length) {
        throw new BadRequestException('Branch not found.');
      }
    }
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (
        err instanceof Prisma.PrismaClientKnownRequestError &&
        err.code === 'P2002'
      ) {
        throw new ConflictException(
          'A payment method with this name already exists.',
        );
      }
      throw err;
    }
  }

  private toDto(row: Row): PaymentMethodDto {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      accountNo: row.accountNo,
      logoUrl: this.images.url(row.logoFileId),
      director: row.director,
      isActive: row.isActive,
      branches: row.branches.map(({ branch }) => branch),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

/** Payment methods usable in a branch: limited to it, or to none. */
export const usableIn = (branchId: string): Prisma.PaymentMethodWhereInput => ({
  OR: [{ branches: { none: {} } }, { branches: { some: { branchId } } }],
});

const TYPE_LABEL: Record<PaymentMethodType, string> = {
  CASH: 'Cash',
  BANK: 'Bank',
  MOBILE_WALLET: 'Mobile wallet',
  CARD: 'Card',
  GATEWAY: 'Payment gateway',
  OTHER: 'Other',
};

function snapshot(row: Row): AuditSnapshot {
  return {
    name: row.name,
    type: TYPE_LABEL[row.type],
    accountNo: row.accountNo,
    director: row.director?.name ?? null,
    isActive: row.isActive ? 'Yes' : 'No',
    branches: row.branches.map(({ branch }) => branch.code),
  };
}
