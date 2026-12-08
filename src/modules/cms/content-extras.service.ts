import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { PublicImagesService } from '../../infrastructure/images/public-images.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { ContentService, snapshot } from './content.service.js';
import { OUTLETS, PAGES } from './definitions.js';
import { type PageBlock, readBlocks } from './page-blocks.js';

const MAX_OUTLET_IMAGES = 20;

/** What only pages, blog posts and outlets have. */
@Injectable()
export class ContentExtras {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PublicImagesService,
    private readonly content: ContentService,
  ) {}

  async blocks(pageId: string): Promise<{ blocks: PageBlock[] }> {
    const page = await this.content.load(PAGES, { id: pageId });
    return { blocks: page.blocks as PageBlock[] };
  }

  async saveBlocks(
    pageId: string,
    input: unknown,
  ): Promise<{ blocks: PageBlock[] }> {
    const blocks = readBlocks(input);
    const current = await this.content.load(PAGES, { id: pageId });
    await this.prisma.$transaction(async (tx) => {
      const saved = await tx.page.update({
        where: { id: pageId },
        data: { blocks: blocks as unknown as Prisma.InputJsonValue },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Page,
          entityId: pageId,
          entityLabel: saved.title.slice(0, 190),
          action: AuditAction.UPDATED,
          before: { blocks: snapshot(current).blocks },
          after: { blocks: snapshot(saved).blocks },
        },
        tx,
      );
    });
    return { blocks };
  }

  /** The pinned posts in their new order; all of them must be named. */
  async orderPinned(ids: string[]): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const pinned = await tx.blogPost.findMany({
        where: { pinnedPosition: { not: null } },
        select: { id: true, title: true },
        orderBy: { pinnedPosition: 'asc' },
      });
      const titles = new Map(pinned.map((p) => [p.id, p.title]));
      if (ids.length !== titles.size || ids.some((id) => !titles.has(id))) {
        throw new BadRequestException(
          'ids must be every pinned post, once. The list may have changed.',
        );
      }
      for (const [i, id] of ids.entries()) {
        await tx.blogPost.update({
          where: { id },
          data: { pinnedPosition: i + 1 },
        });
      }
      const inOrder = (list: string[]) => ({
        order: list.map((id) => titles.get(id)).join(' > '),
      });
      await this.audit.record(
        {
          entityType: AuditEntity.BlogPost,
          entityId: null,
          entityLabel: 'Pinned posts',
          action: AuditAction.UPDATED,
          before: inOrder(pinned.map((p) => p.id)),
          after: inOrder(ids),
        },
        tx,
      );
    });
  }

  async addOutletImage(outletId: string, buffer: Buffer): Promise<object> {
    const images = await this.outletImages(outletId);
    if (images.length >= MAX_OUTLET_IMAGES) {
      throw new ConflictException(
        `An outlet has at most ${MAX_OUTLET_IMAGES} images.`,
      );
    }
    const fileId = await this.images.store(buffer, 1600, 'Image');
    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.outletImage.create({
          data: {
            outletId,
            fileId,
            sortOrder: (images.at(-1)?.sortOrder ?? 0) + 1,
          },
        });
        await this.recordImages(tx, outletId, images.length, 1);
      });
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
    return this.content.find(OUTLETS, { id: outletId });
  }

  async removeOutletImage(outletId: string, imageId: string): Promise<object> {
    const images = await this.outletImages(outletId);
    const image = images.find((i) => i.id === imageId);
    if (!image) throw new NotFoundException('Image not found.');
    await this.prisma.$transaction(async (tx) => {
      await tx.outletImage.delete({ where: { id: imageId } });
      await this.recordImages(tx, outletId, images.length, -1);
    });
    await this.images.delete(image.fileId);
    return this.content.find(OUTLETS, { id: outletId });
  }

  private async outletImages(outletId: string) {
    await this.content.load(OUTLETS, { id: outletId });
    return this.prisma.outletImage.findMany({
      where: { outletId },
      orderBy: { sortOrder: 'asc' },
    });
  }

  private async recordImages(
    tx: Prisma.TransactionClient,
    outletId: string,
    count: number,
    change: number,
  ): Promise<void> {
    const outlet = await tx.outlet.findUniqueOrThrow({
      where: { id: outletId },
      select: { name: true },
    });
    await this.audit.record(
      {
        entityType: AuditEntity.Outlet,
        entityId: outletId,
        entityLabel: outlet.name.slice(0, 190),
        action: AuditAction.UPDATED,
        before: { 'gallery images': count },
        after: { 'gallery images': count + change },
      },
      tx,
    );
  }
}
