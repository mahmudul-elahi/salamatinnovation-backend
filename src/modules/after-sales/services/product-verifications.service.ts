import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { userRefSelect } from '../../accounting/dto/common.dto.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { fileLinkSelect } from '../../files/files.service.js';
import { GeoService } from '../../geo/geo.service.js';
import type {
  CreateProductVerificationDto,
  DecideDto,
  ProductVerificationDto,
  ProductVerificationListDto,
  ReviewQueryDto,
  UpdateProductVerificationDto,
} from '../dto/after-sales.dto.js';
import { AttachmentsService } from './attachments.service.js';

type Tx = Prisma.TransactionClient;

const include = {
  product: { select: { id: true, name: true } },
  invoiceFile: { select: fileLinkSelect },
  createdBy: { select: userRefSelect },
} satisfies Prisma.ProductVerificationInclude;

type Row = Prisma.ProductVerificationGetPayload<{ include: typeof include }>;

/** "Is my product genuine?" requests (Laravel product-verifies). */
@Injectable()
export class ProductVerificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly geo: GeoService,
    private readonly attachments: AttachmentsService,
  ) {}

  async list(query: ReviewQueryDto): Promise<ProductVerificationListDto> {
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.ProductVerificationWhereInput = {
      status: query.status,
      ...(search && {
        OR: [
          { name: contains },
          { phone: { contains: search } },
          { barcode: contains },
          { shopName: contains },
          { product: { name: contains } },
        ],
      }),
    };
    const order = query.sortOrder === 'asc' ? 'asc' : 'desc';
    const [rows, total] = await Promise.all([
      this.prisma.productVerification.findMany({
        where,
        include,
        orderBy: [{ createdAt: order }, { id: order }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.productVerification.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<ProductVerificationDto> {
    return this.toDto(await this.load(id));
  }

  /** `user` null: sent from the storefront. */
  async create(
    user: AuthenticatedUser | null,
    dto: CreateProductVerificationDto,
  ): Promise<ProductVerificationDto> {
    await this.checkProduct(dto.productId);
    const place = await this.geo.check({
      districtId: dto.districtId,
      areaId: dto.areaId,
    });
    return this.save(null, (tx) =>
      tx.productVerification.create({
        data: {
          name: dto.name,
          phone: dto.phone,
          ...optional(dto),
          ...place,
          createdById: user?.id,
        },
        include,
      }),
    );
  }

  async update(
    id: string,
    dto: UpdateProductVerificationDto,
  ): Promise<ProductVerificationDto> {
    const before = await this.load(id);
    if (dto.productId !== before.productId) {
      await this.checkProduct(dto.productId);
    }
    // A new district without an area clears the old area.
    const place = await this.geo.check({
      districtId:
        dto.districtId === undefined
          ? dto.areaId
            ? undefined
            : before.districtId
          : dto.districtId,
      areaId:
        dto.areaId === undefined
          ? dto.districtId === undefined
            ? before.areaId
            : null
          : dto.areaId,
    });
    return this.save(before, (tx) =>
      tx.productVerification.update({
        where: { id },
        data: {
          name: dto.name,
          phone: dto.phone,
          ...optional(dto),
          ...place,
        },
        include,
      }),
    );
  }

  async decide(id: string, dto: DecideDto): Promise<ProductVerificationDto> {
    const before = await this.load(id);
    return this.save(before, (tx) =>
      tx.productVerification.update({ where: { id }, data: dto, include }),
    );
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.productVerification.delete({ where: { id } });
      await this.record(tx, before, null);
    });
    if (before.invoiceFileId) {
      await this.attachments.discard([before.invoiceFileId]);
    }
  }

  /** Attaches the customer's invoice, replacing the old one. */
  async setInvoice(
    user: AuthenticatedUser,
    id: string,
    file: FileToUpload,
  ): Promise<ProductVerificationDto> {
    const before = await this.load(id);
    await this.attachments.store(user.id, file, async (stored) => {
      await this.save(before, (tx) =>
        tx.productVerification.update({
          where: { id },
          data: { invoiceFileId: stored.id },
          include,
        }),
      );
    });
    if (before.invoiceFileId) {
      await this.attachments.discard([before.invoiceFileId]);
    }
    return this.findById(id);
  }

  private async checkProduct(id: string | null | undefined): Promise<void> {
    if (!id) return;
    const product = await this.prisma.product.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });
    if (!product) throw new BadRequestException('Product not found.');
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.productVerification.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Product verification not found.');
    return row;
  }

  private async save(
    before: Row | null,
    write: (tx: Tx) => Promise<Row>,
  ): Promise<ProductVerificationDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const after = await write(tx);
      await this.record(tx, before, after);
      return after;
    });
    return this.toDto(row);
  }

  private async record(
    tx: Tx,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.ProductVerification,
        entityId: row.id,
        entityLabel: `${row.name} (${row.phone})`,
        action: !before
          ? AuditAction.CREATED
          : after
            ? AuditAction.UPDATED
            : AuditAction.DELETED,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private async toDto(row: Row): Promise<ProductVerificationDto> {
    return {
      ...snapshot(row),
      id: row.id,
      product: row.product,
      fullAddress: await this.geo.addressLine({
        street: row.address,
        postcode: row.postcode,
        districtId: row.districtId,
        areaId: row.areaId,
      }),
      invoice:
        row.invoiceFileId && row.invoiceFile
          ? await this.attachments.toDto(row.invoiceFileId, row.invoiceFile)
          : null,
      createdBy: row.createdBy,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }
}

const optional = (dto: UpdateProductVerificationDto) => ({
  email: dto.email,
  productId: dto.productId,
  barcode: dto.barcode,
  shopName: dto.shopName,
  address: dto.address,
  postcode: dto.postcode,
});

const snapshot = (row: Row) => ({
  name: row.name,
  phone: row.phone,
  email: row.email,
  product: row.product?.name ?? null,
  barcode: row.barcode,
  shopName: row.shopName,
  address: row.address,
  postcode: row.postcode,
  districtId: row.districtId,
  areaId: row.areaId,
  invoice: row.invoiceFile?.originalName ?? null,
  status: row.status,
  adminNote: row.adminNote,
});
