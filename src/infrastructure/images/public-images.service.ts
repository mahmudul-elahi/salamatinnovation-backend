import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FilePurpose } from '@prisma/client';
import { FilesService } from '../../modules/files/files.service.js';
import {
  fitWebp,
  type ImageFormat,
  InvalidImageError,
} from './image-processor.js';

/** Logos, icons and banners: decoded, so the name is not trusted. */
export const PUBLIC_IMAGE_FORMATS: readonly ImageFormat[] = [
  'jpeg',
  'png',
  'webp',
  'svg',
];

/** Upload limit; images are shrunk before they are stored. */
export const MAX_PUBLIC_IMAGE_BYTES = 5 * 1024 * 1024;

/**
 * Images anyone may see without signing in: company and storefront logos,
 * payment method logos. Each upload becomes a new PUBLIC_IMAGE file (WebP),
 * served by `GET /api/public/files/<id>.webp` with a year-long cache (a
 * changed logo is a new file). Records keep the file's id.
 */
@Injectable()
export class PublicImagesService {
  private readonly logger = new Logger(PublicImagesService.name);

  constructor(private readonly files: FilesService) {}

  /**
   * Shrinks the upload to fit `maxEdge` and stores it; returns the file's
   * id. `field` names the image in error messages.
   */
  async store(
    buffer: Buffer,
    maxEdge: number,
    field: string,
    uploadedById: string | null = null,
  ): Promise<string> {
    let image: Awaited<ReturnType<typeof fitWebp>>;
    try {
      image = await fitWebp(buffer, maxEdge, { formats: PUBLIC_IMAGE_FORMATS });
    } catch (err) {
      if (err instanceof InvalidImageError) {
        throw new BadRequestException(`${field}: ${err.message}`);
      }
      throw err;
    }
    const file = await this.files.storeImage({
      purpose: FilePurpose.PUBLIC_IMAGE,
      buffer: image.buffer,
      width: image.width,
      height: image.height,
      originalName: `${field.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.webp`,
      uploadedById,
    });
    return file.id;
  }

  /** The public link to a stored image, or null. */
  url(fileId: string | null | undefined): string | null {
    return fileId
      ? this.files.publicUrl({ id: fileId, mimeType: 'image/webp' })
      : null;
  }

  /** Best effort: a leftover file is harmless (the nightly cleanup takes it). */
  async delete(fileId: string | null | undefined): Promise<void> {
    if (!fileId) return;
    try {
      await this.files.remove([fileId]);
    } catch (err) {
      this.logger.warn(
        `[IMAGES] Could not delete ${fileId}: ${(err as Error).message}`,
      );
    }
  }
}
