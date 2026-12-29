import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { FileKind, FilePurpose, FileStatus, type Prisma } from '@prisma/client';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { PublicImagesService } from '../../../infrastructure/images/public-images.service.js';
import { FilesService } from '../../files/files.service.js';
import type { AuditSnapshot } from '../../audit/audit.service.js';
import type {
  AddProductImageDto,
  CreateProductVideoDto,
  ProductImageDto,
  ProductMediaDto,
  ProductVideoDto,
  UpdateProductImageDto,
  UpdateProductVideoDto,
} from '../dto/product-media.dto.js';
import {
  ProductContentSupport,
  type ProductRef,
} from '../product-content.shared.js';

/** Gallery images are shrunk to this longest edge. */
export const GALLERY_MAX_EDGE = 1600;
export const MAX_IMAGES = 60;
export const MAX_VIDEOS = 20;

const colour = {
  select: { id: true, value: true, colorHex: true },
} as const;

const imageInclude = {
  attributeValue: colour,
  file: { select: { width: true, height: true } },
} satisfies Prisma.ProductImageInclude;

const videoInclude = {
  attributeValue: colour,
  file: { select: { id: true, mimeType: true } },
} satisfies Prisma.ProductVideoInclude;

type ImageRow = Prisma.ProductImageGetPayload<{ include: typeof imageInclude }>;
type VideoRow = Prisma.ProductVideoGetPayload<{ include: typeof videoInclude }>;

const order = [{ sortOrder: 'asc' }, { createdAt: 'asc' }] as const;

/**
 * A product's gallery: images per colour (one primary each) and video
 * links (Laravel product_images and product_videos).
 */
@Injectable()
export class ProductMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly images: PublicImagesService,
    private readonly support: ProductContentSupport,
    private readonly files: FilesService,
  ) {}

  async list(productId: string): Promise<ProductMediaDto> {
    await this.support.product(productId);
    return this.media(productId);
  }

  async addImage(
    actor: AuthenticatedUser,
    productId: string,
    buffer: Buffer,
    dto: AddProductImageDto,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    const attributeValueId = dto.attributeValueId ?? null;
    await this.checkColour(productId, attributeValueId);
    const count = await this.prisma.productImage.count({
      where: { productId },
    });
    if (count >= MAX_IMAGES) {
      throw new ConflictException(
        `A product has at most ${MAX_IMAGES} images.`,
      );
    }
    const fileId = await this.images.store(
      buffer,
      GALLERY_MAX_EDGE,
      'Product image',
      actor.id,
    );
    try {
      await this.change(product, async (tx) => {
        const last = await tx.productImage.aggregate({
          where: { productId },
          _max: { sortOrder: true },
        });
        if (dto.isPrimary) {
          await tx.productImage.updateMany({
            where: { productId, attributeValueId },
            data: { isPrimary: false },
          });
        }
        await tx.productImage.create({
          data: {
            productId,
            fileId,
            attributeValueId,
            altText: dto.altText ?? null,
            isPrimary: dto.isPrimary ?? false,
            sortOrder: (last._max.sortOrder ?? 0) + 1,
          },
        });
      });
    } catch (err) {
      await this.images.delete(fileId);
      throw err;
    }
    return this.media(productId);
  }

  async updateImage(
    productId: string,
    imageId: string,
    dto: UpdateProductImageDto,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    const image = await this.image(productId, imageId);
    const attributeValueId =
      dto.attributeValueId !== undefined
        ? dto.attributeValueId
        : image.attributeValueId;
    if (dto.attributeValueId !== undefined) {
      await this.checkColour(productId, attributeValueId);
    }
    const moved = attributeValueId !== image.attributeValueId;
    await this.change(product, async (tx) => {
      if (dto.isPrimary) {
        await tx.productImage.updateMany({
          where: { productId, attributeValueId, id: { not: imageId } },
          data: { isPrimary: false },
        });
      }
      await tx.productImage.update({
        where: { id: imageId },
        data: {
          attributeValueId,
          altText: dto.altText,
          // Moved to another colour, it is primary there only when asked.
          isPrimary: dto.isPrimary ? true : moved ? false : undefined,
        },
      });
    });
    return this.media(productId);
  }

  async removeImage(
    productId: string,
    imageId: string,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    const image = await this.image(productId, imageId);
    await this.change(product, (tx) =>
      tx.productImage.delete({ where: { id: imageId } }),
    );
    await this.images.delete(image.fileId);
    return this.media(productId);
  }

  async reorderImages(
    productId: string,
    ids: string[],
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    await this.change(product, async (tx) => {
      const rows = await tx.productImage.findMany({
        where: { productId },
        select: { id: true },
        orderBy: [...order],
      });
      await reorder(ids, rows, 'image', (id, sortOrder) =>
        tx.productImage.update({ where: { id }, data: { sortOrder } }),
      );
    });
    return this.media(productId);
  }

  async addVideo(
    productId: string,
    dto: CreateProductVideoDto,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    const attributeValueId = dto.attributeValueId ?? null;
    if ((dto.url === undefined) === (dto.fileId === undefined)) {
      throw new BadRequestException('Send either url or fileId.');
    }
    const source = await this.videoSource(dto);
    await this.checkColour(productId, attributeValueId);
    const count = await this.prisma.productVideo.count({
      where: { productId },
    });
    if (count >= MAX_VIDEOS) {
      throw new ConflictException(
        `A product has at most ${MAX_VIDEOS} videos.`,
      );
    }
    await this.change(product, async (tx) => {
      const last = await tx.productVideo.aggregate({
        where: { productId },
        _max: { sortOrder: true },
      });
      await tx.productVideo.create({
        data: {
          productId,
          ...source,
          title: dto.title ?? null,
          attributeValueId,
          sortOrder: (last._max.sortOrder ?? 0) + 1,
        },
      });
    });
    return this.media(productId);
  }

  async updateVideo(
    productId: string,
    videoId: string,
    dto: UpdateProductVideoDto,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    await this.video(productId, videoId);
    const source = await this.videoSource(dto);
    if (dto.attributeValueId !== undefined) {
      await this.checkColour(productId, dto.attributeValueId);
    }
    await this.change(product, (tx) =>
      tx.productVideo.update({
        where: { id: videoId },
        data: {
          ...source,
          title: dto.title,
          attributeValueId: dto.attributeValueId,
        },
      }),
    );
    return this.media(productId);
  }

  async removeVideo(
    productId: string,
    videoId: string,
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    await this.video(productId, videoId);
    await this.change(product, (tx) =>
      tx.productVideo.delete({ where: { id: videoId } }),
    );
    return this.media(productId);
  }

  async reorderVideos(
    productId: string,
    ids: string[],
  ): Promise<ProductMediaDto> {
    const product = await this.support.product(productId);
    await this.change(product, async (tx) => {
      const rows = await tx.productVideo.findMany({
        where: { productId },
        select: { id: true },
        orderBy: [...order],
      });
      await reorder(ids, rows, 'video', (id, sortOrder) =>
        tx.productVideo.update({ where: { id }, data: { sortOrder } }),
      );
    });
    return this.media(productId);
  }

  /**
   * Runs a change in a transaction, keeps one primary image per colour,
   * and records the gallery before and after on the product.
   */
  private async change(
    product: ProductRef,
    apply: (tx: Prisma.TransactionClient) => Promise<unknown>,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const before = await snapshot(tx, product.id);
      await apply(tx);
      await settlePrimary(tx, product.id);
      await this.support.recordChange(
        tx,
        product,
        before,
        await snapshot(tx, product.id),
      );
    });
    this.support.changed(product.id);
  }

  /** The columns for a link or an uploaded video; none when neither is sent. */
  private async videoSource({
    url,
    fileId,
  }: {
    url?: string;
    fileId?: string;
  }): Promise<{ url?: string | null; fileId?: string | null }> {
    if (url !== undefined && fileId !== undefined) {
      throw new BadRequestException('Send either url or fileId, not both.');
    }
    if (url !== undefined) return { url, fileId: null };
    if (fileId === undefined) return {};
    const file = await this.prisma.file.findFirst({
      where: {
        id: fileId,
        purpose: FilePurpose.MEDIA,
        kind: FileKind.VIDEO,
        status: FileStatus.READY,
      },
      select: { id: true },
    });
    if (!file) {
      throw new BadRequestException(
        'fileId must be a video of the media library that finished uploading.',
      );
    }
    return { url: null, fileId };
  }

  /** A colour must be a value of one of the product's attributes. */
  private async checkColour(
    productId: string,
    attributeValueId: string | null,
  ): Promise<void> {
    if (attributeValueId === null) return;
    const value = await this.prisma.attributeValue.findFirst({
      where: {
        id: attributeValueId,
        attribute: { products: { some: { productId } } },
      },
      select: { id: true },
    });
    if (!value) {
      throw new BadRequestException(
        "attributeValueId must be a value of one of the product's attributes.",
      );
    }
  }

  private async image(productId: string, imageId: string) {
    const image = await this.prisma.productImage.findFirst({
      where: { id: imageId, productId },
    });
    if (!image) throw new NotFoundException('This product has no such image.');
    return image;
  }

  private async video(productId: string, videoId: string) {
    const video = await this.prisma.productVideo.findFirst({
      where: { id: videoId, productId },
    });
    if (!video) throw new NotFoundException('This product has no such video.');
    return video;
  }

  private async media(productId: string): Promise<ProductMediaDto> {
    const [images, videos] = await Promise.all([
      this.prisma.productImage.findMany({
        where: { productId },
        include: imageInclude,
        orderBy: [...order],
      }),
      this.prisma.productVideo.findMany({
        where: { productId },
        include: videoInclude,
        orderBy: [...order],
      }),
    ]);
    return {
      images: images.map((row) => this.imageDto(row)),
      videos: videos.map((row) => this.videoDto(row)),
    };
  }

  private imageDto(row: ImageRow): ProductImageDto {
    return {
      id: row.id,
      fileId: row.fileId,
      url: this.images.url(row.fileId)!,
      width: row.file.width,
      height: row.file.height,
      attributeValue: row.attributeValue,
      altText: row.altText,
      sortOrder: row.sortOrder,
      isPrimary: row.isPrimary,
    };
  }

  private videoDto(row: VideoRow): ProductVideoDto {
    return {
      id: row.id,
      url: row.file ? this.files.publicUrl(row.file) : row.url!,
      fileId: row.fileId,
      title: row.title,
      attributeValue: row.attributeValue,
      sortOrder: row.sortOrder,
    };
  }
}

/** Saves a new order: the listed IDs first, the rest after them. */
async function reorder(
  ids: string[],
  rows: { id: string }[],
  noun: string,
  save: (id: string, sortOrder: number) => Promise<unknown>,
): Promise<void> {
  const known = new Set(rows.map((r) => r.id));
  const unknown = ids.find((id) => !known.has(id));
  if (unknown) {
    throw new BadRequestException(
      `${unknown} is not a ${noun} of this product.`,
    );
  }
  const listed = new Set(ids);
  const next = [
    ...ids,
    ...rows.map((r) => r.id).filter((id) => !listed.has(id)),
  ];
  for (const [index, id] of next.entries()) await save(id, index + 1);
}

/**
 * Exactly one primary image per colour (and one among the images for
 * every colour): the first in order when none is, the first primary one
 * when several are.
 */
async function settlePrimary(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<void> {
  const rows = await tx.productImage.findMany({
    where: { productId },
    select: { id: true, attributeValueId: true, isPrimary: true },
    orderBy: [...order],
  });
  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const key = row.attributeValueId ?? '';
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  for (const group of groups.values()) {
    const primary = group.find((r) => r.isPrimary) ?? group[0]!;
    for (const row of group) {
      const should = row.id === primary.id;
      if (row.isPrimary !== should) {
        await tx.productImage.update({
          where: { id: row.id },
          data: { isPrimary: should },
        });
      }
    }
  }
}

async function snapshot(
  tx: Prisma.TransactionClient,
  productId: string,
): Promise<AuditSnapshot> {
  const images = await tx.productImage.findMany({
    where: { productId },
    include: { attributeValue: colour },
    orderBy: [...order],
  });
  const videos = await tx.productVideo.findMany({
    where: { productId },
    include: videoInclude,
    orderBy: [...order],
  });
  return {
    images: images.map(
      (i) =>
        `${i.attributeValue?.value ?? 'All colours'}: ${i.fileId}${i.isPrimary ? ' (primary)' : ''}${i.altText ? ` "${i.altText}"` : ''}`,
    ),
    videos: videos.map(
      (v) =>
        `${v.attributeValue?.value ?? 'All colours'}: ${v.url ?? `file ${v.fileId}`}${v.title ? ` "${v.title}"` : ''}`,
    ),
  };
}
