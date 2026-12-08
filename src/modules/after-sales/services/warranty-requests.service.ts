import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, DocumentType, type Prisma } from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { userRefSelect } from '../../accounting/dto/common.dto.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { DocumentSequenceService } from '../../document-sequences/document-sequence.service.js';
import { fileLinkSelect } from '../../files/files.service.js';
import type {
  CreateWarrantyRequestDto,
  UpdateWarrantyRequestDto,
  WarrantyRequestDto,
  WarrantyRequestListDto,
  WarrantyRequestQueryDto,
} from '../dto/after-sales.dto.js';
import { AttachmentsService } from './attachments.service.js';

type Tx = Prisma.TransactionClient;

const MAX_ATTACHMENTS = 5;

const include = {
  createdBy: { select: userRefSelect },
  attachments: {
    include: { file: { select: fileLinkSelect } },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.WarrantyRequestInclude;

type Row = Prisma.WarrantyRequestGetPayload<{ include: typeof include }>;

/** Customers asking for warranty service (Laravel claims, "warranties"). */
@Injectable()
export class WarrantyRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly sequences: DocumentSequenceService,
    private readonly attachments: AttachmentsService,
  ) {}

  async list(query: WarrantyRequestQueryDto): Promise<WarrantyRequestListDto> {
    const search = query.search?.trim();
    const contains = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.WarrantyRequestWhereInput = {
      status: query.status,
      ...(search && {
        OR: [
          { number: contains },
          { name: contains },
          { phone: { contains: search } },
          { productName: contains },
          { serial: contains },
        ],
      }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.warrantyRequest.findMany({
        where,
        include,
        orderBy: { numberValue: query.sortOrder === 'asc' ? 'asc' : 'desc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.warrantyRequest.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<WarrantyRequestDto> {
    return this.toDto(await this.load(id));
  }

  /** `user` null: sent from the storefront. */
  async create(
    user: AuthenticatedUser | null,
    dto: CreateWarrantyRequestDto,
  ): Promise<WarrantyRequestDto> {
    const row = await this.prisma.$transaction(async (tx) => {
      const { value, number } = await this.sequences.next(
        tx,
        DocumentType.WARRANTY_REQUEST,
      );
      const saved = await tx.warrantyRequest.create({
        data: {
          name: dto.name,
          phone: dto.phone,
          productName: dto.productName,
          serial: dto.serial,
          message: dto.message,
          adminNote: dto.adminNote,
          number,
          numberValue: value,
          createdById: user?.id,
        },
        include,
      });
      await this.record(tx, AuditAction.CREATED, null, saved);
      return saved;
    });
    return this.toDto(row);
  }

  async update(
    id: string,
    dto: UpdateWarrantyRequestDto,
  ): Promise<WarrantyRequestDto> {
    const before = await this.load(id);
    const row = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.warrantyRequest.update({
        where: { id },
        data: dto,
        include,
      });
      await this.record(tx, AuditAction.UPDATED, before, saved);
      return saved;
    });
    return this.toDto(row);
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.warrantyRequest.delete({ where: { id } });
      await this.record(tx, AuditAction.DELETED, before, null);
    });
    await this.attachments.discard(before.attachments.map((a) => a.fileId));
  }

  async addAttachment(
    user: AuthenticatedUser,
    id: string,
    file: FileToUpload,
  ): Promise<WarrantyRequestDto> {
    const before = await this.load(id);
    const full = `A request holds at most ${MAX_ATTACHMENTS} files.`;
    if (before.attachments.length >= MAX_ATTACHMENTS) {
      throw new ConflictException(full);
    }
    await this.attachments.store(user.id, file, (stored) =>
      this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM warranty_requests WHERE id = ${id} FOR UPDATE`;
        await tx.warrantyAttachment.create({
          data: { requestId: id, fileId: stored.id },
        });
        const saved = await tx.warrantyRequest.findUniqueOrThrow({
          where: { id },
          include,
        });
        if (saved.attachments.length > MAX_ATTACHMENTS) {
          throw new ConflictException(full);
        }
        await this.record(tx, AuditAction.UPDATED, before, saved);
      }),
    );
    return this.findById(id);
  }

  async removeAttachment(
    id: string,
    attachmentId: string,
  ): Promise<WarrantyRequestDto> {
    const before = await this.load(id);
    const attachment = before.attachments.find((a) => a.id === attachmentId);
    if (!attachment) throw new NotFoundException('Attachment not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.warrantyAttachment.deleteMany({ where: { id: attachmentId } });
      const saved = await tx.warrantyRequest.findUniqueOrThrow({
        where: { id },
        include,
      });
      await this.record(tx, AuditAction.UPDATED, before, saved);
    });
    await this.attachments.discard([attachment.fileId]);
    return this.findById(id);
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.warrantyRequest.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Warranty request not found.');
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
        entityType: AuditEntity.WarrantyRequest,
        entityId: row.id,
        entityLabel: row.number,
        action,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private async toDto(row: Row): Promise<WarrantyRequestDto> {
    const { numberValue: _value, createdById: _creator, ...fields } = row;
    return {
      ...fields,
      attachments: await Promise.all(
        row.attachments.map((a) => this.attachments.toDto(a.id, a.file)),
      ),
    };
  }
}

const snapshot = (row: Row) => ({
  name: row.name,
  phone: row.phone,
  productName: row.productName,
  serial: row.serial,
  message: row.message,
  adminNote: row.adminNote,
  status: row.status,
  attachments: row.attachments.map((a) => a.file.originalName),
});
