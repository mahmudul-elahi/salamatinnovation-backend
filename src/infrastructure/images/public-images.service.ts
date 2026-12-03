import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import type { Env } from '../../config/env.schema.js';
import { MinioService } from '../minio/minio.service.js';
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

const FOLDER = 'public';
const NAME_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.webp$/;

/**
 * Images anyone may see without signing in: company and storefront logos,
 * payment method logos. Each upload becomes a WebP file under a new random
 * name, served by `GET /api/public/images/:name` with a year-long cache
 * (a changed logo gets a new name). The bucket itself stays private.
 */
@Injectable()
export class PublicImagesService {
  private readonly logger = new Logger(PublicImagesService.name);
  private readonly baseUrl: string;

  constructor(
    private readonly storage: MinioService,
    config: ConfigService<Env, true>,
  ) {
    const api = config.get('PUBLIC_API_URL', { infer: true }) ?? '';
    this.baseUrl = `${api}/api/public/images`;
  }

  /**
   * Shrinks the upload to fit `maxEdge` and stores it; returns its storage
   * key. `field` names the image in error messages.
   */
  async store(buffer: Buffer, maxEdge: number, field: string): Promise<string> {
    let image: Buffer;
    try {
      ({ buffer: image } = await fitWebp(buffer, maxEdge, {
        formats: PUBLIC_IMAGE_FORMATS,
      }));
    } catch (err) {
      if (err instanceof InvalidImageError) {
        throw new BadRequestException(`${field}: ${err.message}`);
      }
      throw err;
    }
    const key = `${FOLDER}/${randomUUID()}.webp`;
    await this.storage.uploadBuffer(image, key, 'image/webp');
    return key;
  }

  /** The public link to a stored image, or null. */
  url(key: string | null | undefined): string | null {
    return key ? `${this.baseUrl}/${key.slice(FOLDER.length + 1)}` : null;
  }

  async open(name: string): Promise<Readable> {
    if (!NAME_PATTERN.test(name)) throw new NotFoundException();
    try {
      return await this.storage.getFileStream(`${FOLDER}/${name}`);
    } catch {
      throw new NotFoundException();
    }
  }

  /** Best effort: a leftover file is harmless, a failed request is not. */
  async delete(key: string | null | undefined): Promise<void> {
    if (!key) return;
    try {
      await this.storage.deleteFile(key);
    } catch (err) {
      this.logger.warn(
        `[IMAGES] Could not delete ${key}: ${(err as Error).message}`,
      );
    }
  }
}
