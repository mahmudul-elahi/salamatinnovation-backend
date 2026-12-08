import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type ContactMessage } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { Plain } from '../../common/types/plain.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import type {
  ContactMessageDto,
  MessageQueryDto,
  SendMessageDto,
} from './dto/inbox.dto.js';

/** What visitors send with the website's contact form. */
@Injectable()
export class ContactMessagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async send(dto: Plain<SendMessageDto>): Promise<void> {
    await this.prisma.contactMessage.create({ data: { ...dto } });
  }

  async list(
    query: MessageQueryDto,
  ): Promise<PaginatedResult<ContactMessageDto>> {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const where = {
      readAt:
        query.isRead === undefined
          ? undefined
          : query.isRead
            ? { not: null }
            : null,
      OR: search
        ? [{ name: like }, { email: like }, { subject: like }]
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.contactMessage.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.contactMessage.count({ where }),
    ]);
    return createPaginatedResult(rows, total, query.page, query.limit);
  }

  async markRead(id: string): Promise<ContactMessageDto> {
    const row = await this.load(id);
    if (row.readAt) return row;
    return this.prisma.$transaction(async (tx) => {
      const read = await tx.contactMessage.update({
        where: { id },
        data: { readAt: new Date() },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.ContactMessage,
          entityId: id,
          entityLabel: row.subject,
          action: AuditAction.UPDATED,
          before: { read: false },
          after: { read: true },
        },
        tx,
      );
      return read;
    });
  }

  async remove(id: string): Promise<void> {
    const row = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.contactMessage.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.ContactMessage,
          entityId: id,
          entityLabel: row.subject,
          action: AuditAction.DELETED,
          before: { name: row.name, email: row.email, subject: row.subject },
        },
        tx,
      );
    });
  }

  private async load(id: string): Promise<ContactMessage> {
    const row = await this.prisma.contactMessage.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Message not found.');
    return row;
  }
}
