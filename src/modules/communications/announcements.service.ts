import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AuditAction, type Prisma, PublishState } from '@prisma/client';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import {
  fromCalendarDate,
  toCalendarDate,
  todayIn,
} from '../../common/time/calendar-date.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import {
  assertDepartments,
  audienceIds,
  links,
  refSelect,
} from './audience.js';
import type {
  AnnouncementDto,
  AnnouncementQueryDto,
  AnnouncementStatus,
  CreateAnnouncementDto,
  OwnAnnouncementDto,
  UpdateAnnouncementDto,
} from './dto/communications.dto.js';
import {
  attachmentInclude,
  HrAttachmentsService,
} from './hr-attachments.service.js';

type Tx = Prisma.TransactionClient;

const include = {
  departments: refSelect,
  attachments: attachmentInclude,
  acknowledgements: {
    select: {
      createdAt: true,
      employee: { select: { userId: true, user: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'asc' },
  },
} satisfies Prisma.AnnouncementInclude;
type Row = Prisma.AnnouncementGetPayload<{ include: typeof include }>;

@Injectable()
export class AnnouncementsService {
  private readonly logger = new Logger(AnnouncementsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly attachments: HrAttachmentsService,
  ) {}

  async list(query: AnnouncementQueryDto) {
    const search = query.search?.trim();
    const today = await this.today();
    const where: Prisma.AnnouncementWhereInput = {
      priority: query.priority,
      ...(search && { title: { contains: search, mode: 'insensitive' } }),
      ...(query.status && { AND: withStatus(query.status, today) }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        include,
        orderBy: [{ publishDate: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.announcement.count({ where }),
    ]);
    return createPaginatedResult(
      await Promise.all(rows.map((row) => this.toDto(row, today))),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<AnnouncementDto> {
    return this.toDto(await this.load(id), await this.today());
  }

  /** What this employee should see now, newest first. */
  async listOwn(employeeId: string): Promise<OwnAnnouncementDto[]> {
    const rows = await this.prisma.announcement.findMany({
      where: await this.forEmployee(employeeId),
      include,
      orderBy: [{ publishDate: 'desc' }, { createdAt: 'desc' }],
      take: 100,
    });
    return Promise.all(
      rows.map(async (row) => ({
        ...(await this.common(row)),
        acknowledged: row.acknowledgements.some(
          (a) => a.employee.userId === employeeId,
        ),
      })),
    );
  }

  /** "I have read this." Saying it twice changes nothing. */
  async acknowledge(employeeId: string, id: string): Promise<void> {
    const found = await this.prisma.announcement.count({
      where: { ...(await this.forEmployee(employeeId)), id },
    });
    if (!found) throw new NotFoundException('Announcement not found.');
    await this.prisma.announcementReceipt.createMany({
      data: [{ announcementId: id, employeeId }],
      skipDuplicates: true,
    });
  }

  create(userId: string, dto: CreateAnnouncementDto): Promise<AnnouncementDto> {
    return this.save(userId, null, dto);
  }

  async update(
    userId: string,
    id: string,
    dto: UpdateAnnouncementDto,
  ): Promise<AnnouncementDto> {
    return this.save(userId, await this.load(id), dto);
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.announcement.delete({ where: { id } });
      await this.record(tx, before, null);
    });
    await this.attachments.discard(before.attachments.map((a) => a.fileId));
  }

  async addAttachment(
    userId: string,
    id: string,
    file: FileToUpload,
  ): Promise<AnnouncementDto> {
    const before = await this.load(id);
    await this.attachments.add(
      userId,
      { announcementId: id },
      file,
      async (tx, name) => {
        await tx.$queryRaw`SELECT id FROM announcements WHERE id = ${id} FOR UPDATE`;
        await this.recordFile(tx, before, null, name);
      },
    );
    return this.findById(id);
  }

  async removeAttachment(id: string, fileId: string): Promise<AnnouncementDto> {
    const before = await this.load(id);
    await this.attachments.remove({ announcementId: id }, fileId, (tx, name) =>
      this.recordFile(tx, before, name, null),
    );
    return this.findById(id);
  }

  /** Scheduled ones are announced on their day. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'announcements-publish' })
  @OnOneInstance({ key: 'announcements:publish' })
  async publishDue(): Promise<void> {
    const due = await this.prisma.announcement.findMany({
      where: { AND: withStatus('LIVE', await this.today()), notifiedAt: null },
      include,
    });
    for (const row of due) await this.announce(row);
    if (due.length) {
      this.logger.log(`[JOB] Published ${due.length} announcement(s).`);
    }
  }

  private async save(
    userId: string,
    before: Row | null,
    dto: UpdateAnnouncementDto,
  ): Promise<AnnouncementDto> {
    const today = await this.today();
    const publishDate = dto.publishDate
      ? fromCalendarDate(dto.publishDate)
      : (before?.publishDate ?? today);
    const expiryDate =
      dto.expiryDate === undefined
        ? (before?.expiryDate ?? null)
        : dto.expiryDate && fromCalendarDate(dto.expiryDate);
    if (expiryDate && expiryDate < publishDate) {
      throw new BadRequestException('expiryDate is before publishDate.');
    }
    const saved = await this.prisma.$transaction(async (tx) => {
      await assertDepartments(tx, dto.departmentIds);
      const data = {
        title: dto.title!,
        description: dto.description,
        publishDate,
        expiryDate: expiryDate || null,
        priority: dto.priority,
        state: dto.state,
        acknowledgementRequired: dto.acknowledgementRequired,
        departments: links(dto.departmentIds, !before),
      };
      const row = before
        ? await tx.announcement.update({
            where: { id: before.id },
            data,
            include,
          })
        : await tx.announcement.create({
            data: { ...data, createdById: userId },
            include,
          });
      await this.record(tx, before, row);
      return row;
    });
    if (statusOf(saved, today) === 'LIVE') await this.announce(saved);
    return this.toDto(saved, today);
  }

  /** Tells the audience once. */
  private async announce(row: Row): Promise<void> {
    const { count } = await this.prisma.announcement.updateMany({
      where: { id: row.id, notifiedAt: null },
      data: { notifiedAt: new Date() },
    });
    if (count === 0) return;
    await this.notifications.notify(
      await audienceIds(
        this.prisma,
        row.departments.map((d) => d.id),
      ),
      {
        type: 'announcements.published',
        title: `Announcement: ${row.title}`,
        body: row.acknowledgementRequired
          ? 'Please confirm that you have read it.'
          : null,
        data: { announcementId: row.id, priority: row.priority },
      },
    );
  }

  private async today(): Promise<Date> {
    return todayIn((await this.settings.get(COMPANY_SETTINGS)).timeZone);
  }

  private async forEmployee(
    employeeId: string,
  ): Promise<Prisma.AnnouncementWhereInput> {
    const employee = await this.prisma.employee.findUnique({
      where: { userId: employeeId },
      select: { departmentId: true },
    });
    if (!employee) {
      throw new NotFoundException('You do not have an employee profile.');
    }
    return {
      AND: withStatus('LIVE', await this.today()),
      OR: [
        { departments: { none: {} } },
        { departments: { some: { id: employee.departmentId } } },
      ],
    };
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.announcement.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Announcement not found.');
    return row;
  }

  private async common(row: Row) {
    return {
      id: row.id,
      title: row.title,
      description: row.description,
      publishDate: toCalendarDate(row.publishDate),
      expiryDate: row.expiryDate && toCalendarDate(row.expiryDate),
      priority: row.priority,
      acknowledgementRequired: row.acknowledgementRequired,
      attachments: await this.attachments.toDtos(row.attachments),
    };
  }

  private async toDto(row: Row, today: Date): Promise<AnnouncementDto> {
    return {
      ...(await this.common(row)),
      state: row.state,
      status: statusOf(row, today),
      departments: row.departments,
      acknowledgedBy: row.acknowledgements.map((a) => ({
        id: a.employee.userId,
        name: a.employee.user.name,
        at: a.createdAt,
      })),
      createdAt: row.createdAt,
    };
  }

  private record(tx: Tx, before: Row | null, after: Row | null): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.Announcement,
        entityId: row.id,
        entityLabel: row.title,
        action: !before
          ? AuditAction.CREATED
          : after
            ? AuditAction.UPDATED
            : AuditAction.DELETED,
        ...(before && { before: snapshot(before) }),
        ...(after && { after: snapshot(after) }),
      },
      tx,
    );
  }

  private recordFile(
    tx: Tx,
    row: Row,
    before: string | null,
    after: string | null,
  ): Promise<void> {
    return this.audit.record(
      {
        entityType: AuditEntity.Announcement,
        entityId: row.id,
        entityLabel: row.title,
        action: AuditAction.UPDATED,
        before: { attachment: before },
        after: { attachment: after },
      },
      tx,
    );
  }
}

export function statusOf(
  row: { state: PublishState; publishDate: Date; expiryDate: Date | null },
  today: Date,
): AnnouncementStatus {
  if (row.state === PublishState.DRAFT) return 'DRAFT';
  if (row.state === PublishState.ARCHIVED) return 'ARCHIVED';
  if (row.expiryDate && row.expiryDate < today) return 'ARCHIVED';
  return row.publishDate > today ? 'SCHEDULED' : 'LIVE';
}

/** The same, as a filter. */
function withStatus(
  status: AnnouncementStatus,
  today: Date,
): Prisma.AnnouncementWhereInput {
  const open = [{ expiryDate: null }, { expiryDate: { gte: today } }];
  switch (status) {
    case 'DRAFT':
      return { state: PublishState.DRAFT };
    case 'ARCHIVED':
      return {
        OR: [
          { state: PublishState.ARCHIVED },
          { state: PublishState.PUBLISHED, expiryDate: { lt: today } },
        ],
      };
    case 'SCHEDULED':
      return { state: PublishState.PUBLISHED, publishDate: { gt: today } };
    case 'LIVE':
      return {
        state: PublishState.PUBLISHED,
        publishDate: { lte: today },
        OR: open,
      };
  }
}

const snapshot = (row: Row): AuditSnapshot => ({
  title: row.title,
  description: row.description,
  publishDate: toCalendarDate(row.publishDate),
  expiryDate: row.expiryDate && toCalendarDate(row.expiryDate),
  priority: row.priority,
  state: row.state,
  acknowledgementRequired: row.acknowledgementRequired,
  departments: row.departments.map((d) => d.name),
});
