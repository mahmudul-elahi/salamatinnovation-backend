import { Injectable, Logger } from '@nestjs/common';
import { FilePurpose, type Prisma } from '@prisma/client';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import { fileLinkSelect, FilesService } from '../../files/files.service.js';
import type { LinkedFileDto } from '../dto/after-sales.dto.js';

type LinkedFile = Prisma.FileGetPayload<{ select: typeof fileLinkSelect }>;

/** Photos and invoices customers send in (purpose SERVICE_ATTACHMENT). */
@Injectable()
export class AttachmentsService {
  private readonly logger = new Logger(AttachmentsService.name);

  constructor(private readonly files: FilesService) {}

  async toDto(id: string, file: LinkedFile): Promise<LinkedFileDto> {
    return {
      id,
      fileName: file.originalName,
      mimeType: file.mimeType,
      url: await this.files.url(file),
    };
  }

  /** Stores the file and saves it with `save`; drops it if that fails. */
  async store(
    userId: string,
    file: FileToUpload,
    save: (stored: { id: string; originalName: string }) => Promise<void>,
  ): Promise<void> {
    const stored = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.SERVICE_ATTACHMENT,
      uploadedById: userId,
    });
    try {
      await save(stored);
    } catch (err) {
      await this.discard([stored.id]);
      throw err;
    }
  }

  /** Best effort: the nightly cleanup takes what is left. */
  async discard(fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    try {
      await this.files.remove(fileIds);
    } catch (err) {
      this.logger.warn(
        `[AFTER-SALES] Could not delete ${fileIds.length} file(s): ${(err as Error).message}`,
      );
    }
  }
}
