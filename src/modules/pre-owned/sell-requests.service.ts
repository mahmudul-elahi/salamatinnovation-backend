import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma, SellRequestStatus } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { Plain } from '../../common/types/plain.js';
import { moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { isInUse } from '../catalog/prisma-errors.js';
import type {
  AnswerSellRequestDto,
  CreateSellRequestDto,
  DeviceFeatureDto,
  SellRequestDto,
  SellRequestQueryDto,
  StaffSellRequestDto,
  UpdateSellRequestDto,
} from './sell-request.dto.js';

const MAX_IMAGES = 10;
/** Waiting for an answer, per account. */
const MAX_PENDING = 10;

const ref = { select: { id: true, name: true } } as const;
const include = {
  category: ref,
  brand: ref,
  district: ref,
  account: { select: { name: true, contactId: true } },
  contact: { select: { name: true } },
  images: {
    select: { id: true, fileId: true, sortOrder: true },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.SellRequestInclude;
type Row = Prisma.SellRequestGetPayload<{ include: typeof include }>;

/** Used devices customers offer us (Laravel sell_device_requests). */
@Injectable()
export class SellRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  // ------------------------------------------------------------------- staff

  async list(
    query: SellRequestQueryDto,
    contactId?: string,
  ): Promise<PaginatedResult<StaffSellRequestDto>> {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const seq = /^(?:SDR-)?0*(\d{1,9})$/i.exec(search ?? '')?.[1];
    const where: Prisma.SellRequestWhereInput = {
      status: query.status,
      AND: [
        contactId ? { OR: [{ contactId }, { account: { contactId } }] } : {},
        search
          ? {
              OR: [
                { title: like },
                { model: like },
                { phone: { contains: search } },
                { account: { name: like } },
                ...(seq ? [{ seq: Number(seq) }] : []),
              ],
            }
          : {},
      ],
    };
    return this.page(where, query, (row) => this.toStaff(row));
  }

  async findById(id: string): Promise<StaffSellRequestDto> {
    return this.toStaff(await this.load({ id }));
  }

  async answer(
    id: string,
    dto: AnswerSellRequestDto,
  ): Promise<StaffSellRequestDto> {
    const current = await this.load({ id });
    const row = await this.prisma.$transaction(async (tx) => {
      const updated = await tx.sellRequest.update({
        where: { id },
        data: { status: dto.status, adminNote: dto.adminNote },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.SellRequest,
          entityId: id,
          entityLabel: numberOf(updated),
          action: AuditAction.UPDATED,
          before: { status: current.status, adminNote: current.adminNote },
          after: { status: updated.status, adminNote: updated.adminNote },
        },
        tx,
      );
      return updated;
    });
    return this.toStaff(row);
  }

  async remove(id: string): Promise<void> {
    await this.delete(await this.load({ id }));
  }

  // ---------------------------------------------------------------- customer

  mine(
    accountId: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<SellRequestDto>> {
    return this.page({ accountId }, query, (row) => this.toDto(row));
  }

  async findMine(accountId: string, id: string): Promise<SellRequestDto> {
    return this.toDto(await this.load({ id, accountId }));
  }

  async create(
    account: { id: string; contactId: string | null },
    dto: Plain<CreateSellRequestDto>,
  ): Promise<SellRequestDto> {
    const pending = await this.prisma.sellRequest.count({
      where: { accountId: account.id, status: SellRequestStatus.PENDING },
    });
    if (pending >= MAX_PENDING) {
      throw new ConflictException(
        `${MAX_PENDING} of your requests are waiting for an answer already.`,
      );
    }
    return this.saving(() =>
      this.prisma.$transaction(async (tx) => {
        const row = await tx.sellRequest.create({
          data: {
            ...dto,
            features: plainFeatures(dto.features),
            accountId: account.id,
            contactId: account.contactId,
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.SellRequest,
            entityId: row.id,
            entityLabel: numberOf(row),
            action: AuditAction.CREATED,
            after: {
              title: row.title,
              phone: row.phone,
              askingPrice: moneyText(row.askingPrice),
            },
          },
          tx,
        );
        return row;
      }),
    );
  }

  /** Until staff answer it. */
  async update(
    accountId: string,
    id: string,
    dto: Plain<UpdateSellRequestDto>,
  ): Promise<SellRequestDto> {
    await this.open(accountId, id);
    return this.saving(() =>
      this.prisma.sellRequest.update({
        where: { id, status: SellRequestStatus.PENDING },
        data: { ...dto, features: plainFeatures(dto.features) },
        include,
      }),
    );
  }

  async removeMine(accountId: string, id: string): Promise<void> {
    await this.delete(await this.open(accountId, id));
  }

  async addImage(
    accountId: string,
    id: string,
    buffer: Buffer,
  ): Promise<SellRequestDto> {
    const row = await this.open(accountId, id);
    if (row.images.length >= MAX_IMAGES) {
      throw new ConflictException(
        `A request has at most ${MAX_IMAGES} photos.`,
      );
    }
    const fileId = await this.images.store(buffer, 1600, 'Photo');
    try {
      await this.prisma.sellRequestImage.create({
        data: {
          requestId: id,
          fileId,
          sortOrder: (row.images.at(-1)?.sortOrder ?? 0) + 1,
        },
      });
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
    return this.findMine(accountId, id);
  }

  async removeImage(
    accountId: string,
    id: string,
    imageId: string,
  ): Promise<SellRequestDto> {
    const row = await this.open(accountId, id);
    const image = row.images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundException('Photo not found.');
    await this.prisma.sellRequestImage.delete({ where: { id: imageId } });
    await this.images.delete(image.fileId);
    return this.findMine(accountId, id);
  }

  // ----------------------------------------------------------------- helpers

  private async page<T>(
    where: Prisma.SellRequestWhereInput,
    query: PaginationDto,
    toDto: (row: Row) => T,
  ): Promise<PaginatedResult<T>> {
    const [rows, total] = await Promise.all([
      this.prisma.sellRequest.findMany({
        where,
        include,
        orderBy: { seq: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.sellRequest.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  private async load(where: Prisma.SellRequestWhereInput): Promise<Row> {
    const row = await this.prisma.sellRequest.findFirst({ where, include });
    if (!row) throw new NotFoundException('Request not found.');
    return row;
  }

  private async open(accountId: string, id: string): Promise<Row> {
    const row = await this.load({ id, accountId });
    if (row.status !== SellRequestStatus.PENDING) {
      throw new ConflictException('We are already looking at this request.');
    }
    return row;
  }

  private async saving(save: () => Promise<Row>): Promise<SellRequestDto> {
    try {
      return this.toDto(await save());
    } catch (err) {
      if (isInUse(err)) {
        throw new BadRequestException(
          'The category, brand or district does not exist.',
        );
      }
      throw err;
    }
  }

  private async delete(row: Row): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.sellRequest.delete({ where: { id: row.id } });
      await this.audit.record(
        {
          entityType: AuditEntity.SellRequest,
          entityId: row.id,
          entityLabel: numberOf(row),
          action: AuditAction.DELETED,
          before: { title: row.title, phone: row.phone, status: row.status },
        },
        tx,
      );
    });
    for (const { fileId } of row.images) await this.images.delete(fileId);
  }

  private toDto(row: Row): Plain<SellRequestDto> {
    return {
      id: row.id,
      number: numberOf(row),
      status: row.status,
      title: row.title,
      category: row.category,
      brand: row.brand,
      district: row.district,
      model: row.model,
      condition: row.condition,
      ram: row.ram,
      storage: row.storage,
      color: row.color,
      isExchangePossible: row.isExchangePossible,
      askingPrice: moneyText(row.askingPrice)!,
      isNegotiable: row.isNegotiable,
      videoUrl: row.videoUrl,
      description: row.description,
      phone: row.phone,
      features: row.features as unknown as DeviceFeatureDto[],
      images: row.images.map((image) => ({
        id: image.id,
        url: this.images.url(image.fileId)!,
      })),
      createdAt: row.createdAt,
    };
  }

  private toStaff(row: Row): StaffSellRequestDto {
    return {
      ...this.toDto(row),
      customer: row.account?.name ?? row.contact?.name ?? null,
      contactId: row.account?.contactId ?? row.contactId,
      adminNote: row.adminNote,
    };
  }
}

const numberOf = ({ seq }: { seq: number }) =>
  `SDR-${String(seq).padStart(6, '0')}`;

const plainFeatures = (features?: DeviceFeatureDto[]) =>
  features?.map(({ name, value }) => ({ name, value }));
