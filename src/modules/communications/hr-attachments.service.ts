import {
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { FilePurpose, type Prisma } from '@prisma/client';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { PrismaService } from '../../database/prisma.service.js';
import type { AttachmentDto } from '../after-sales/dto/after-sales.dto.js';
import { fileLinkSelect, FilesService } from '../files/files.service.js';

const MAX_ATTACHMENTS = 10;

export const attachmentInclude = {
  include: { file: { select: fileLinkSelect } },
  orderBy: { createdAt: 'asc' },
} satisfies Prisma.LeaveRequest$attachmentsArgs;

type Row = Prisma.HrAttachmentGetPayload<
  Pick<typeof attachmentInclude, 'include'>
>;
type Owner = { leaveRequestId: string } | { announcementId: string };

/** Files on leave requests and announcements: images and PDFs, 5 MB each. */
@Injectable()
export class HrAttachmentsService {
  private readonly logger = new Logger(HrAttachmentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  toDtos(rows: Row[]): Promise<AttachmentDto[]> {
    return Promise.all(
      rows.map(async ({ id, file }) => ({
        id,
        fileName: file.originalName,
        mimeType: file.mimeType,
        url: await this.files.url(file),
      })),
    );
  }

  /** `check` runs in the saving transaction, and may lock and record. */
  async add(
    userId: string,
    owner: Owner,
    file: FileToUpload,
    check: (tx: Prisma.TransactionClient, fileName: string) => Promise<void>,
  ): Promise<void> {
    const stored = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.HR_ATTACHMENT,
      uploadedById: userId,
    });
    try {
      await this.prisma.$transaction(async (tx) => {
        await check(tx, stored.originalName);
        if (
          (await tx.hrAttachment.count({ where: owner })) >= MAX_ATTACHMENTS
        ) {
          throw new ConflictException(`At most ${MAX_ATTACHMENTS} files.`);
        }
        await tx.hrAttachment.create({ data: { ...owner, fileId: stored.id } });
      });
    } catch (err) {
      await this.discard([stored.id]);
      throw err;
    }
  }

  async remove(
    owner: Owner,
    id: string,
    check: (tx: Prisma.TransactionClient, fileName: string) => Promise<void>,
  ): Promise<void> {
    const row = await this.prisma.hrAttachment.findFirst({
      where: { ...owner, id },
      include: { file: { select: { originalName: true } } },
    });
    if (!row) throw new NotFoundException('Attachment not found.');
    await this.prisma.$transaction(async (tx) => {
      await check(tx, row.file.originalName);
      await tx.hrAttachment.deleteMany({ where: { id } });
    });
    await this.discard([row.fileId]);
  }

  /** Best effort: the nightly cleanup takes what is left. */
  async discard(fileIds: string[]): Promise<void> {
    if (fileIds.length === 0) return;
    try {
      await this.files.remove(fileIds);
    } catch (err) {
      this.logger.warn(
        `[HR] Could not delete ${fileIds.length} file(s): ${(err as Error).message}`,
      );
    }
  }
}
