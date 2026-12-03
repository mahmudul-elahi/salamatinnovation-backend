import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { FilePurpose } from '@prisma/client';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  fitWebp,
  type ImageFormat,
  InvalidImageError,
  squareWebp,
} from '../../infrastructure/images/image-processor.js';
import { type FileLink, FilesService } from '../files/files.service.js';

/** Formats accepted for photos and logos (read from the bytes). */
export const PARTY_IMAGE_FORMATS: readonly ImageFormat[] = [
  'jpeg',
  'png',
  'webp',
];
export const MAX_PARTY_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_PARTY_DOCUMENT_BYTES = 20 * 1024 * 1024;

/** A face (square, 512 px plus a 128 px copy) or a logo (fits 512 px, not cropped). */
export type PartyImageShape = 'photo' | 'logo';

const SIZE = 512;
const THUMB = 128;

/**
 * Photos, logos and documents of contacts and partners: stored through
 * FilesService (purposes PARTY_IMAGE, PARTY_DOCUMENT), private, with
 * signed links.
 */
@Injectable()
export class PartyFilesService {
  private readonly logger = new Logger(PartyFilesService.name);

  constructor(private readonly files: FilesService) {}

  /** Shrinks the image to WebP and stores it; returns the file id. */
  async storeImage(
    file: FileToUpload | undefined,
    shape: PartyImageShape,
    uploadedById: string,
  ): Promise<string> {
    if (!file) throw new BadRequestException('Attach the image as "file".');
    try {
      if (shape === 'photo') {
        const [photo, thumb] = await squareWebp(file.buffer, [SIZE, THUMB], {
          formats: PARTY_IMAGE_FORMATS,
        });
        const stored = await this.files.storeImage({
          purpose: FilePurpose.PARTY_IMAGE,
          buffer: photo.buffer,
          width: photo.width,
          height: photo.height,
          variants: { [THUMB]: thumb.buffer },
          originalName: 'photo.webp',
          uploadedById,
        });
        return stored.id;
      }
      const logo = await fitWebp(file.buffer, SIZE, {
        formats: PARTY_IMAGE_FORMATS,
      });
      const stored = await this.files.storeImage({
        purpose: FilePurpose.PARTY_IMAGE,
        buffer: logo.buffer,
        width: logo.width,
        height: logo.height,
        originalName: 'logo.webp',
        uploadedById,
      });
      return stored.id;
    } catch (err) {
      if (err instanceof InvalidImageError) {
        throw new BadRequestException(`Image: ${err.message}`);
      }
      throw err;
    }
  }

  /** Stores a document as uploaded (type from the bytes, malware scan). */
  async storeDocument(
    file: FileToUpload | undefined,
    uploadedById: string,
  ): Promise<string> {
    if (!file) throw new BadRequestException('Attach the document as "file".');
    const stored = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.PARTY_DOCUMENT,
      uploadedById,
    });
    return stored.id;
  }

  /** A signed link (an hour), optionally to the copy nearest `width`. */
  link(file: FileLink | null | undefined, width?: number) {
    return file ? this.files.url(file, { width }) : Promise.resolve(null);
  }

  /** Best effort: a leftover file is harmless (the nightly cleanup takes it). */
  async discard(...ids: (string | null | undefined)[]): Promise<void> {
    const real = ids.filter((id): id is string => Boolean(id));
    if (real.length === 0) return;
    try {
      await this.files.remove(real);
    } catch (err) {
      this.logger.warn(
        `[PARTIES] Could not delete ${real.length} file(s): ${(err as Error).message}`,
      );
    }
  }

  /**
   * Runs the save with the just-stored file; deletes the file if it fails,
   * and the replaced one once it succeeds.
   */
  async replace<T>(
    stored: string,
    previous: string | null | undefined,
    save: () => Promise<T>,
  ): Promise<T> {
    let result: T;
    try {
      result = await save();
    } catch (err) {
      await this.discard(stored);
      throw err;
    }
    await this.discard(previous);
    return result;
  }
}
