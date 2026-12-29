import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  DiscountType,
  OrderStatus,
  Prisma,
  SalesChannel,
} from '@prisma/client';
import { Decimal } from 'decimal.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../../common/time/calendar-date.js';
import type { Plain } from '../../../common/types/plain.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { sum } from '../../accounting/ledger/allocation.js';
import { AccountingSupport } from '../../accounting/services/accounting-support.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../../catalog/prisma-errors.js';
import {
  assertUsable,
  type CouponLine,
  couponShares,
  couponState,
} from '../coupon-rules.js';
import type {
  CouponDto,
  CouponQueryDto,
  CouponTargetDto,
  CouponUseDto,
  CreateCouponDto,
  PublicCouponDto,
  UpdateCouponDto,
} from '../dto/coupon.dto.js';
import { LoyaltyService } from './loyalty.service.js';

type Tx = Prisma.TransactionClient;

const include = {
  minTier: { select: { id: true, name: true, minPoints: true } },
  targets: {
    include: {
      product: { select: { name: true } },
      category: { select: { name: true } },
      brand: { select: { name: true } },
      preOwned: {
        select: {
          serialUnit: {
            select: {
              serial: true,
              variant: { select: { product: { select: { name: true } } } },
            },
          },
        },
      },
    },
  },
  _count: {
    select: {
      orders: {
        where: { deletedAt: null, status: { not: OrderStatus.CANCELLED } },
      },
      sales: { where: { deletedAt: null } },
    },
  },
} satisfies Prisma.CouponInclude;

type Row = Prisma.CouponGetPayload<{ include: typeof include }>;

/** Who is buying, as far as known. */
export interface CouponCustomer {
  contactId?: string | null;
  /** A storefront account: only what it did itself counts for a tier. */
  accountId?: string | null;
  email?: string | null;
}

export interface BasketLine {
  variantId: string;
  preOwnedId?: string | null;
  /** Before the coupon, without the care plan. */
  amount: Decimal;
}

export interface AppliedCoupon {
  id: string;
  code: string;
  /** Off each line, in order. */
  shares: Decimal[];
  discount: Decimal;
}

/**
 * Coupons. Orders and sales `apply` one to their lines, and `claim` it in
 * the transaction that saves them, so a limit holds when two people use
 * the last one at once.
 */
@Injectable()
export class CouponsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly accounting: AccountingSupport,
    private readonly loyalty: LoyaltyService,
  ) {}

  // ------------------------------------------------------------------- using

  /**
   * What a coupon takes off a basket, or a 400. `agreed`: the order or sale
   * already has it, so only the basket has to qualify.
   */
  async apply(
    code: string,
    lines: BasketLine[],
    {
      channel,
      customer = {},
      agreed = false,
    }: { channel: SalesChannel; customer?: CouponCustomer; agreed?: boolean },
    db: Tx = this.prisma,
  ): Promise<AppliedCoupon> {
    const row = await db.coupon.findUnique({
      where: { code },
      include: { targets: true, minTier: true },
    });
    if (!row) throw new BadRequestException(`Coupon ${code} does not exist.`);
    if (!agreed) {
      assertUsable(row, await this.accounting.today(), channel);
      if (row.minTier) {
        const points = await this.loyalty.points(customer);
        if (points === null) {
          throw new BadRequestException(
            `Coupon ${code} is for ${row.minTier.name} members; please sign in.`,
          );
        }
        if (points < row.minTier.minPoints) {
          throw new BadRequestException(
            `Coupon ${code} is for ${row.minTier.name} members and above.`,
          );
        }
      }
      await this.checkLimits(db, row, customer);
    }
    const shares = couponShares(
      {
        code,
        discountType: row.discountType,
        discountValue: new Decimal(row.discountValue.toString()),
        minPurchase: row.minPurchase && new Decimal(row.minPurchase.toString()),
        targets: row.targets,
      },
      await this.couponLines(lines, db),
    );
    return { id: row.id, code, shares, discount: sum(shares) };
  }

  /** Checks the limits again, under the coupon's lock; call after saving. */
  async claim(
    tx: Tx,
    couponId: string,
    customer: CouponCustomer,
    /** The order or sale itself. */
    ownId: string,
  ): Promise<void> {
    await tx.$queryRaw`SELECT id FROM coupons WHERE id = ${couponId} FOR NO KEY UPDATE`;
    const row = await tx.coupon.findUniqueOrThrow({ where: { id: couponId } });
    await this.checkLimits(tx, row, customer, ownId);
  }

  private async checkLimits(
    db: Tx,
    coupon: {
      id: string;
      code: string;
      usageLimit: number | null;
      perCustomerLimit: number | null;
    },
    { contactId, accountId, email }: CouponCustomer,
    ownId?: string,
  ): Promise<void> {
    const order = {
      couponId: coupon.id,
      id: { not: ownId },
      deletedAt: null,
      status: { not: OrderStatus.CANCELLED },
    } satisfies Prisma.OrderWhereInput;
    const sale = { couponId: coupon.id, id: { not: ownId }, deletedAt: null };
    if (coupon.usageLimit !== null) {
      const used =
        (await db.order.count({ where: order })) +
        (await db.sale.count({ where: sale }));
      if (used >= coupon.usageLimit) {
        throw new BadRequestException(`Coupon ${coupon.code} is used up.`);
      }
    }
    const same: Prisma.OrderWhereInput[] = [
      ...(contactId ? [{ customerId: contactId }] : []),
      ...(accountId ? [{ accountId }] : []),
      ...(email
        ? [{ email: { equals: email, mode: 'insensitive' as const } }]
        : []),
    ];
    if (coupon.perCustomerLimit !== null && same.length > 0) {
      const used =
        (await db.order.count({ where: { ...order, OR: same } })) +
        (contactId
          ? await db.sale.count({ where: { ...sale, customerId: contactId } })
          : 0);
      if (used >= coupon.perCustomerLimit) {
        throw new BadRequestException(
          `Coupon ${coupon.code} was already used by this customer.`,
        );
      }
    }
  }

  private async couponLines(
    lines: BasketLine[],
    db: Tx,
  ): Promise<CouponLine[]> {
    const [variants, categories] = [
      await db.productVariant.findMany({
        where: { id: { in: lines.map((l) => l.variantId) } },
        select: {
          id: true,
          product: { select: { id: true, brandId: true, categoryId: true } },
        },
      }),
      await db.category.findMany({ select: { id: true, parentId: true } }),
    ];
    const products = new Map(variants.map((v) => [v.id, v.product]));
    const parents = new Map(categories.map((c) => [c.id, c.parentId]));
    return lines.map(({ variantId, preOwnedId = null, amount }) => {
      const product = products.get(variantId)!;
      const categoryIds: string[] = [];
      for (
        let id: string | null | undefined = product.categoryId;
        id && !categoryIds.includes(id);
        id = parents.get(id)
      ) {
        categoryIds.push(id);
      }
      return {
        productId: product.id,
        brandId: product.brandId,
        categoryIds,
        preOwnedId,
        amount,
      };
    });
  }

  // ---------------------------------------------------------------- managing

  async list(query: CouponQueryDto): Promise<PaginatedResult<CouponDto>> {
    const today = await this.accounting.today();
    const search = query.search?.trim();
    const where: Prisma.CouponWhereInput = {
      ...(search && { code: { contains: search.toUpperCase() } }),
      ...(query.state && {
        isActive: query.state !== 'INACTIVE',
        ...(query.state === 'ACTIVE' && running(today)),
        ...(query.state === 'SCHEDULED' && { startDate: { gt: today } }),
        // As couponState: not started yet wins.
        ...(query.state === 'EXPIRED' && {
          startDate: { lte: today },
          endDate: { lt: today },
        }),
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.coupon.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.coupon.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map((row) => toDto(row, today)),
      total,
      query.page,
      query.limit,
    );
  }

  /** Those customers can use online today. */
  async listPublic(): Promise<PublicCouponDto[]> {
    const rows = await this.prisma.coupon.findMany({
      where: {
        isPublic: true,
        isActive: true,
        channels: { has: SalesChannel.ONLINE },
        ...running(await this.accounting.today()),
      },
      include,
      orderBy: [{ endDate: 'asc' }, { code: 'asc' }],
      take: 100,
    });
    return rows
      .filter((row) => row.usageLimit === null || uses(row) < row.usageLimit)
      .map(toPublic);
  }

  async findById(id: string): Promise<CouponDto> {
    return toDto(await this.load(id), await this.accounting.today());
  }

  async create(dto: CreateCouponDto): Promise<CouponDto> {
    return this.save(null, dto);
  }

  /** What it takes off, and from what, is fixed once it was used. */
  async update(id: string, dto: UpdateCouponDto): Promise<CouponDto> {
    return this.save(id, dto);
  }

  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.coupon.delete({ where: { id } });
        await this.record(tx, AuditAction.DELETED, current, null);
      });
    } catch (err) {
      if (isInUse(err)) {
        throw new ConflictException(
          `${current.code} was used; switch it off instead (isActive: false).`,
        );
      }
      throw err;
    }
  }

  async uses(
    id: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<CouponUseDto>> {
    await this.load(id);
    const all = Prisma.sql`
      SELECT 'ORDER' AS type, id, number, "customerId", "couponDiscount", "createdAt"
      FROM orders
      WHERE "couponId" = ${id} AND "deletedAt" IS NULL AND status <> 'CANCELLED'
      UNION ALL
      SELECT 'SALE', id, number, "customerId", "couponDiscount", "createdAt"
      FROM sales WHERE "couponId" = ${id} AND "deletedAt" IS NULL`;
    const [rows, [{ total }]] = await Promise.all([
      this.prisma.$queryRaw<CouponUseDto[]>`
        SELECT u.type, u.id, u.number, c.name AS customer, c.phone,
               u."couponDiscount"::numeric(15, 2)::text AS discount,
               u."createdAt" AS at
        FROM (${all}) u JOIN contacts c ON c.id = u."customerId"
        ORDER BY u."createdAt" DESC, u.id
        LIMIT ${query.limit} OFFSET ${query.skip}`,
      this.prisma.$queryRaw<{ total: number }[]>`
        SELECT count(*)::int AS total FROM (${all}) u`,
    ]);
    return createPaginatedResult(rows, total, query.page, query.limit);
  }

  // ----------------------------------------------------------------- helpers

  private async save(
    id: string | null,
    dto: UpdateCouponDto,
  ): Promise<CouponDto> {
    const {
      productIds,
      categoryIds,
      brandIds,
      preOwnedIds,
      allPreOwned,
      ...fields
    } = dto;
    const data = {
      ...fields,
      ...(fields.startDate && {
        startDate: fromCalendarDate(fields.startDate),
      }),
      ...(fields.endDate && { endDate: fromCalendarDate(fields.endDate) }),
    };
    const lists = Object.entries({
      productId: productIds,
      categoryId: categoryIds,
      brandId: brandIds,
      preOwnedId: preOwnedIds,
    });
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        let before: Row | null = null;
        if (id) {
          // Nobody claims it meanwhile.
          await tx.$queryRaw`SELECT id FROM coupons WHERE id = ${id} FOR UPDATE`;
          before = await this.load(id, tx);
          await tx.coupon.update({ where: { id }, data });
        }
        const couponId =
          id ??
          (
            await tx.coupon.create({
              data: {
                ...data,
                channels: data.channels ?? [SalesChannel.ONLINE],
              } as Prisma.CouponUncheckedCreateInput,
            })
          ).id;
        for (const [field, ids] of lists) {
          if (!ids) continue;
          await tx.couponTarget.deleteMany({
            where: { couponId, [field]: { not: null } },
          });
          await tx.couponTarget.createMany({
            data: ids.map((target) => ({ couponId, [field]: target })),
          });
        }
        if (allPreOwned !== undefined) {
          await tx.couponTarget.deleteMany({
            where: { couponId, allPreOwned: true },
          });
          if (allPreOwned) {
            await tx.couponTarget.create({
              data: { couponId, allPreOwned: true },
            });
          }
        }
        const after = await this.load(couponId, tx);
        check(after);
        if (before && terms(before) !== terms(after)) {
          const used =
            (await tx.order.count({ where: { couponId } })) +
            (await tx.sale.count({ where: { couponId } }));
          if (used > 0) {
            throw new ConflictException(
              `${before.code} was used: its code, discount, minimum and products can't change. Make a new coupon.`,
            );
          }
        }
        await this.record(
          tx,
          before ? AuditAction.UPDATED : AuditAction.CREATED,
          before,
          after,
        );
        return after;
      });
      return toDto(saved, await this.accounting.today());
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException(`Coupon ${dto.code} already exists.`);
      }
      if (isInUse(err)) {
        throw new BadRequestException(
          'A product, category, brand, used device or tier does not exist.',
        );
      }
      throw err;
    }
  }

  private async load(id: string, db: Tx = this.prisma): Promise<Row> {
    const row = await db.coupon.findUnique({ where: { id }, include });
    if (!row) throw new NotFoundException('Coupon not found.');
    return row;
  }

  private async record(
    tx: Tx,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.Coupon,
        entityId: row.id,
        entityLabel: row.code,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }
}

const running = (today: Date) => ({
  startDate: { lte: today },
  endDate: { gte: today },
});

const uses = (row: Row) => row._count.orders + row._count.sales;

function check(row: Row): void {
  if (row.endDate < row.startDate) {
    throw new BadRequestException('endDate cannot be before startDate.');
  }
  const value = new Decimal(row.discountValue.toString());
  if (value.lte(0)) {
    throw new BadRequestException('discountValue must be above 0.');
  }
  if (row.discountType === DiscountType.PERCENT && value.gt(100)) {
    throw new BadRequestException('A percentage is at most 100.');
  }
}

const targetDtos = (row: Row): CouponTargetDto[] =>
  row.targets.map((t) =>
    t.product
      ? { type: 'PRODUCT', id: t.productId!, name: t.product.name }
      : t.category
        ? { type: 'CATEGORY', id: t.categoryId!, name: t.category.name }
        : t.brand
          ? { type: 'BRAND', id: t.brandId!, name: t.brand.name }
          : t.preOwned
            ? {
                type: 'PRE_OWNED',
                id: t.preOwnedId!,
                name: t.preOwned.serialUnit.variant.product.name,
              }
            : {
                type: 'ALL_PRE_OWNED',
                id: 'ALL_PRE_OWNED',
                name: 'All used devices',
              },
  );

/** What agreed orders and sales depend on. */
const terms = (row: Row): string =>
  JSON.stringify([
    row.code,
    row.discountType,
    moneyText(row.discountValue),
    moneyText(row.minPurchase),
    targetDtos(row)
      .map((t) => t.id)
      .sort((a, b) => a.localeCompare(b)),
  ]);

const toPublic = (row: Row): Plain<PublicCouponDto> => ({
  code: row.code,
  discountType: row.discountType,
  discountValue: moneyText(row.discountValue)!,
  minPurchase: moneyText(row.minPurchase),
  startDate: toCalendarDate(row.startDate),
  endDate: toCalendarDate(row.endDate),
  minTier: row.minTier?.name ?? null,
  targets: targetDtos(row),
});

const toDto = (row: Row, today: Date): CouponDto => ({
  ...toPublic(row),
  id: row.id,
  state: couponState(row, today),
  isActive: row.isActive,
  isPublic: row.isPublic,
  allPreOwned: row.targets.some((t) => t.allPreOwned),
  channels: row.channels,
  usageLimit: row.usageLimit,
  perCustomerLimit: row.perCustomerLimit,
  minTierId: row.minTierId,
  uses: uses(row),
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

function snapshot(row: Row): AuditSnapshot {
  const { targets, ...coupon } = toPublic(row);
  return {
    ...coupon,
    for: targets.map((t) => `${t.type} ${t.name}`),
    channels: row.channels,
    usageLimit: row.usageLimit,
    perCustomerLimit: row.perCustomerLimit,
    isPublic: row.isPublic ? 'Yes' : 'No',
    isActive: row.isActive ? 'Yes' : 'No',
  };
}
