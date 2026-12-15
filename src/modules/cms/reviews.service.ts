import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  OrderStatus,
  type Prisma,
  ReviewStatus,
} from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { Plain } from '../../common/types/plain.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { isInUse, isUniqueViolation } from '../catalog/prisma-errors.js';
import type {
  CreateReviewDto,
  MyReviewDto,
  RatingSummaryDto,
  ReviewableItemDto,
  ReviewDto,
  ReviewQueryDto,
  ReviewSummaryDto,
  SaveMyReviewDto,
  ShopReviewDto,
  UpdateReviewDto,
} from './dto/reviews.dto.js';

const MAX_PHOTOS = 4;

const include = {
  product: { select: { id: true, name: true, slug: true } },
  orderItem: { select: { order: { select: { number: true } } } },
  account: { select: { contactId: true } },
  images: { select: { id: true, fileId: true }, orderBy: { id: 'asc' } },
} satisfies Prisma.ReviewInclude;
type Row = Prisma.ReviewGetPayload<{ include: typeof include }>;

/** Written by a buyer: only they decide its stars and words. */
const VERIFIED = { isStaffEntry: false, orderItemId: { not: null } };

/** What buyers think of products, shown once staff approve it. */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  // ------------------------------------------------------------------- staff

  list(
    query: ReviewQueryDto,
    contactId?: string,
  ): Promise<PaginatedResult<ReviewDto>> {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    return this.page(
      {
        status: query.status,
        rating: query.rating,
        productId: query.productId,
        isStaffEntry: query.isStaffEntry,
        account: contactId ? { contactId } : undefined,
        OR: search
          ? [
              { customerName: like },
              { comment: like },
              { product: { name: like } },
            ]
          : undefined,
      },
      query,
      (row) => this.toStaff(row),
    );
  }

  async summary(): Promise<ReviewSummaryDto> {
    const [rating, statuses, verified] = await Promise.all([
      this.rating({}),
      this.prisma.review.groupBy({ by: ['status'], _count: true }),
      this.prisma.review.count({
        where: { ...VERIFIED, status: ReviewStatus.APPROVED },
      }),
    ]);
    const counts = new Map(statuses.map((s) => [s.status, s._count]));
    return {
      ...rating,
      statuses: Object.fromEntries(
        Object.values(ReviewStatus).map((s) => [s, counts.get(s) ?? 0]),
      ) as Record<ReviewStatus, number>,
      verified,
    };
  }

  async findById(id: string): Promise<ReviewDto> {
    return this.toStaff(await this.load({ id }));
  }

  /** One staff type in, e.g. left in the shop. Never marked verified. */
  async create(dto: Plain<CreateReviewDto>): Promise<ReviewDto> {
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const saved = await tx.review.create({
          data: {
            ...dto,
            status: dto.status ?? ReviewStatus.APPROVED,
            isStaffEntry: true,
          },
          include,
        });
        await this.record(tx, AuditAction.CREATED, null, saved);
        return saved;
      });
      return this.toStaff(row);
    } catch (err) {
      if (isInUse(err)) throw new BadRequestException('Product not found.');
      throw err;
    }
  }

  /** Approve, hide or answer; a customer's own words stay as they are. */
  async update(id: string, dto: Plain<UpdateReviewDto>): Promise<ReviewDto> {
    const current = await this.load({ id });
    const { status, reply, ...words } = dto;
    if (
      !current.isStaffEntry &&
      Object.values(words).some((value) => value !== undefined)
    ) {
      throw new ConflictException(
        'A customer wrote this review: approve it, hide it or reply to it.',
      );
    }
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.review.update({
        where: { id },
        data: { ...words, reply, status },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, saved);
      return saved;
    });
    return this.toStaff(row);
  }

  async remove(id: string): Promise<void> {
    await this.delete(await this.load({ id }));
  }

  // ----------------------------------------------------------------- website

  async shop(productId: string, query: PaginationDto) {
    const [summary, page] = await Promise.all([
      this.rating({ productId }),
      this.page({ productId, status: ReviewStatus.APPROVED }, query, (row) =>
        this.toShop(row),
      ),
    ]);
    return { summary, ...page };
  }

  /** Average and stars of the approved reviews. */
  async rating(where: {
    productId?: string;
  }): Promise<Plain<RatingSummaryDto>> {
    const rows = await this.prisma.review.groupBy({
      by: ['rating'],
      where: { ...where, status: ReviewStatus.APPROVED },
      _count: true,
    });
    const stars = Object.fromEntries(
      [1, 2, 3, 4, 5].map((star) => [
        star,
        rows.find((r) => r.rating === star)?._count ?? 0,
      ]),
    ) as RatingSummaryDto['stars'];
    const count = rows.reduce((total, r) => total + r._count, 0);
    const total = rows.reduce((all, r) => all + r.rating * r._count, 0);
    return {
      average: count ? Math.round((total / count) * 10) / 10 : null,
      count,
      stars,
    };
  }

  // ---------------------------------------------------------------- customer

  /** What I received, with my review of it. */
  async reviewable(
    accountId: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<ReviewableItemDto>> {
    const where = received(accountId);
    const [rows, total] = await Promise.all([
      this.prisma.orderItem.findMany({
        where,
        select: {
          id: true,
          order: { select: { number: true, createdAt: true } },
          variant: {
            select: {
              name: true,
              product: {
                select: {
                  ...include.product.select,
                  thumbnailFileId: true,
                },
              },
            },
          },
          review: { include },
        },
        orderBy: [{ order: { createdAt: 'desc' } }, { sortOrder: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.orderItem.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(({ id, order, variant, review }) => {
        const { thumbnailFileId, ...product } = variant.product;
        return {
          orderItemId: id,
          orderNumber: order.number,
          orderedAt: order.createdAt,
          product,
          variantName: variant.name,
          imageUrl: this.images.url(thumbnailFileId),
          review: review && this.toMine(review),
        };
      }),
      total,
      query.page,
      query.limit,
    );
  }

  mine(
    accountId: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<MyReviewDto>> {
    return this.page({ accountId }, query, (row) => this.toMine(row));
  }

  /** Writes or changes my review; staff look at it again. */
  async save(
    customer: { id: string; name: string },
    orderItemId: string,
    dto: SaveMyReviewDto,
  ): Promise<MyReviewDto> {
    const item = await this.prisma.orderItem.findFirst({
      where: { id: orderItemId, ...received(customer.id) },
      select: { variant: { select: { productId: true } } },
    });
    if (!item) {
      throw new NotFoundException(
        'You can review what you bought once the order is complete.',
      );
    }
    const words = {
      rating: dto.rating,
      comment: dto.comment ?? null,
      customerName: customer.name,
      status: ReviewStatus.PENDING,
    };
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const current = await tx.review.findUnique({
          where: { orderItemId },
          include,
        });
        const saved = await tx.review.upsert({
          where: { orderItemId },
          create: {
            ...words,
            orderItemId,
            accountId: customer.id,
            productId: item.variant.productId,
          },
          update: words,
          include,
        });
        await this.record(
          tx,
          current ? AuditAction.UPDATED : AuditAction.CREATED,
          current,
          saved,
        );
        return saved;
      });
      return this.toMine(row);
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('You just reviewed this.');
      }
      throw err;
    }
  }

  async removeMine(accountId: string, orderItemId: string): Promise<void> {
    await this.delete(await this.load({ accountId, orderItemId }));
  }

  /** A new photo is looked at too. */
  async addImage(
    accountId: string,
    orderItemId: string,
    buffer: Buffer,
  ): Promise<MyReviewDto> {
    const current = await this.load({ accountId, orderItemId });
    if (current.images.length >= MAX_PHOTOS) {
      throw new ConflictException(`A review has at most ${MAX_PHOTOS} photos.`);
    }
    const fileId = await this.images.store(buffer, 1600, 'Photo');
    try {
      return this.toMine(
        await this.change(current, {
          status: ReviewStatus.PENDING,
          images: { create: { fileId } },
        }),
      );
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
  }

  async removeImage(
    accountId: string,
    orderItemId: string,
    imageId: string,
  ): Promise<MyReviewDto> {
    const current = await this.load({ accountId, orderItemId });
    const image = current.images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundException('Photo not found.');
    const row = await this.change(current, {
      images: { delete: { id: imageId } },
    });
    await this.images.delete(image.fileId);
    return this.toMine(row);
  }

  /** Staff add photos only to reviews they typed in. */
  async addStaffImage(id: string, buffer: Buffer): Promise<ReviewDto> {
    const current = await this.staffEntry(id);
    if (current.images.length >= MAX_PHOTOS) {
      throw new ConflictException(`A review has at most ${MAX_PHOTOS} photos.`);
    }
    const fileId = await this.images.store(buffer, 1600, 'Photo');
    try {
      return this.toStaff(
        await this.change(current, { images: { create: { fileId } } }),
      );
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
  }

  async removeStaffImage(id: string, imageId: string): Promise<ReviewDto> {
    const current = await this.staffEntry(id);
    const image = current.images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundException('Photo not found.');
    const row = await this.change(current, {
      images: { delete: { id: imageId } },
    });
    await this.images.delete(image.fileId);
    return this.toStaff(row);
  }

  private async staffEntry(id: string): Promise<Row> {
    const current = await this.load({ id });
    if (!current.isStaffEntry) {
      throw new ConflictException(
        "A customer's photos are their own: staff add photos only to reviews typed in here.",
      );
    }
    return current;
  }

  // ----------------------------------------------------------------- helpers

  private async page<T>(
    where: Prisma.ReviewWhereInput,
    query: PaginationDto,
    toDto: (row: Row) => T,
  ): Promise<PaginatedResult<T>> {
    const [rows, total] = await Promise.all([
      this.prisma.review.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.review.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  private async load(where: Prisma.ReviewWhereInput): Promise<Row> {
    const row = await this.prisma.review.findFirst({ where, include });
    if (!row) throw new NotFoundException('Review not found.');
    return row;
  }

  private change(current: Row, data: Prisma.ReviewUpdateInput): Promise<Row> {
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.review.update({
        where: { id: current.id },
        data,
        include,
      });
      await this.record(tx, AuditAction.UPDATED, current, saved);
      return saved;
    });
  }

  private async delete(row: Row): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.review.delete({ where: { id: row.id } });
      await this.record(tx, AuditAction.DELETED, row, null);
    });
    for (const { fileId } of row.images) await this.images.delete(fileId);
  }

  private record(
    tx: Prisma.TransactionClient,
    action: AuditAction,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    const snapshot = (r: Row) => ({
      customerName: r.customerName,
      rating: r.rating,
      comment: r.comment,
      reply: r.reply,
      status: r.status,
      photos: r.images.length,
    });
    return this.audit.record(
      {
        entityType: AuditEntity.Review,
        entityId: row.id,
        entityLabel: `${row.product.name}: ${row.customerName}`.slice(0, 190),
        action,
        before: before && snapshot(before),
        after: after && snapshot(after),
      },
      tx,
    );
  }

  private toShop(row: Row): Plain<ShopReviewDto> {
    return {
      id: row.id,
      customerName: row.customerName,
      rating: row.rating,
      comment: row.comment,
      reply: row.reply,
      isVerified: !row.isStaffEntry && row.orderItemId !== null,
      images: row.images.map((image) => ({
        id: image.id,
        url: this.images.url(image.fileId)!,
      })),
      createdAt: row.createdAt,
    };
  }

  private toMine(row: Row): Plain<MyReviewDto> {
    return { ...this.toShop(row), status: row.status, product: row.product };
  }

  private toStaff(row: Row): ReviewDto {
    return {
      ...this.toMine(row),
      isStaffEntry: row.isStaffEntry,
      orderNumber: row.orderItem?.order.number ?? null,
      contactId: row.account?.contactId ?? null,
      updatedAt: row.updatedAt,
    };
  }
}

/** Goods of the account's completed orders. */
const received = (accountId: string) =>
  ({
    order: { accountId, status: OrderStatus.COMPLETE, deletedAt: null },
  }) satisfies Prisma.OrderItemWhereInput;
