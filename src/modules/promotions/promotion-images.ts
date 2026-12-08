import { Injectable } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import type { AuditEntityType } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import {
  imageChange,
  type ImageSlot,
  replaceImage,
} from '../catalog/catalog-images.js';

/** Sets or removes one image of a record, with its audit entry. */
@Injectable()
export class PromotionImages {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
  ) {}

  url(fileId: string | null): string | null {
    return this.images.url(fileId);
  }

  async delete(...fileIds: (string | null)[]): Promise<void> {
    for (const id of fileIds) await this.images.delete(id);
  }

  replace<T>(
    record: { type: AuditEntityType; id: string; label: string },
    slot: ImageSlot<string>,
    buffer: Buffer | null,
    previous: string | null,
    save: (tx: Prisma.TransactionClient, fileId: string | null) => Promise<T>,
  ): Promise<T> {
    return replaceImage(this.images, slot, buffer, previous, (fileId) =>
      this.prisma.$transaction(async (tx) => {
        const saved = await save(tx, fileId);
        await this.audit.record(
          {
            entityType: record.type,
            entityId: record.id,
            entityLabel: record.label,
            action: AuditAction.UPDATED,
            ...imageChange(slot.label, previous, fileId),
          },
          tx,
        );
        return saved;
      }),
    );
  }
}
