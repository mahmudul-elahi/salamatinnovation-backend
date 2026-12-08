import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  FileKind,
  FilePurpose,
  type Prisma,
} from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { Plain } from '../../common/types/plain.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccountingSupport } from '../accounting/services/accounting-support.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { fileLinkSelect, FilesService } from '../files/files.service.js';
import type {
  ApplicantDetailDto,
  ApplicantDto,
  ApplicantQueryDto,
  ApplyForJobDto,
  UpdateApplicantDto,
} from './dto/inbox.dto.js';

const include = {
  career: { select: { id: true, heading: true } },
} satisfies Prisma.JobApplicantInclude;
type Row = Prisma.JobApplicantGetPayload<{ include: typeof include }>;

/** People who applied on the website; CVs are private files. */
@Injectable()
export class ApplicantsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly files: FilesService,
    private readonly accounting: AccountingSupport,
  ) {}

  async list(query: ApplicantQueryDto): Promise<PaginatedResult<ApplicantDto>> {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.JobApplicantWhereInput = {
      careerId: query.careerId,
      status: query.status,
      OR: search
        ? [{ name: like }, { email: like }, { phone: { contains: search } }]
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.jobApplicant.findMany({
        where,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.jobApplicant.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<ApplicantDetailDto> {
    const row = await this.prisma.jobApplicant.findUnique({
      where: { id },
      include: {
        ...include,
        cv: { select: fileLinkSelect },
        photo: { select: fileLinkSelect },
      },
    });
    if (!row) throw new NotFoundException('Applicant not found.');
    return {
      ...toDto(row),
      cvUrl: await this.files.url(row.cv),
      photoUrl: row.photo && (await this.files.url(row.photo)),
    };
  }

  async update(id: string, dto: UpdateApplicantDto): Promise<ApplicantDto> {
    const current = await this.load(id);
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.jobApplicant.update({
        where: { id },
        data: { status: dto.status },
        include,
      });
      await this.record(
        tx,
        row,
        AuditAction.UPDATED,
        { status: current.status },
        { status: row.status },
      );
      return toDto(row);
    });
  }

  async remove(id: string): Promise<void> {
    const row = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.jobApplicant.delete({ where: { id } });
      await this.record(tx, row, AuditAction.DELETED, {
        name: row.name,
        job: row.career.heading,
        status: row.status,
      });
    });
    await this.files.remove(ids(row.cvFileId, row.photoFileId));
  }

  /** From the website, until the deadline has passed. */
  async apply(
    slug: string,
    dto: Plain<ApplyForJobDto>,
    cv: FileToUpload,
    photo: FileToUpload | undefined,
  ): Promise<void> {
    const career = await this.prisma.career.findFirst({
      where: { slug, isActive: true },
      select: { id: true, deadline: true },
    });
    if (!career) throw new NotFoundException('Job not found.');
    if (career.deadline && career.deadline < (await this.accounting.today())) {
      throw new ConflictException('This job is closed for applications.');
    }
    const cvFileId = await this.store(cv, 'cv', false);
    let photoFileId: string | null = null;
    try {
      if (photo) photoFileId = await this.store(photo, 'photo', true);
      await this.prisma.$transaction(async (tx) => {
        const row = await tx.jobApplicant.create({
          data: { ...dto, careerId: career.id, cvFileId, photoFileId },
          include,
        });
        await this.record(tx, row, AuditAction.CREATED, null, {
          name: row.name,
          job: row.career.heading,
          status: row.status,
        });
      });
    } catch (err) {
      await this.files.remove(ids(cvFileId, photoFileId));
      throw err;
    }
  }

  private async store(
    file: FileToUpload,
    field: string,
    isImage: boolean,
  ): Promise<string> {
    const { id, kind } = await this.files.store({
      buffer: file.buffer,
      originalName: file.originalname,
      latin1Name: true,
      purpose: FilePurpose.JOB_APPLICATION,
      uploadedById: null,
    });
    if ((kind === FileKind.IMAGE) !== isImage) {
      await this.files.remove([id]);
      throw new BadRequestException(
        `${field} must be ${isImage ? 'an image' : 'a PDF or Word file'}.`,
      );
    }
    return id;
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.jobApplicant.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Applicant not found.');
    return row;
  }

  private record(
    tx: Prisma.TransactionClient,
    row: Row,
    action: AuditAction,
    before: Record<string, string> | null,
    after: Record<string, string> | null = null,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.JobApplicant,
        entityId: row.id,
        entityLabel: row.name,
        action,
        before,
        after,
      },
      tx,
    );
  }
}

const ids = (...list: (string | null)[]) => list.filter((id) => id !== null);

const toDto = (row: Row): Plain<ApplicantDto> => ({
  id: row.id,
  career: row.career,
  name: row.name,
  email: row.email,
  phone: row.phone,
  gender: row.gender,
  age: row.age,
  department: row.department,
  skills: row.skills,
  reasonToJoin: row.reasonToJoin,
  whyChooseYou: row.whyChooseYou,
  status: row.status,
  createdAt: row.createdAt,
});
