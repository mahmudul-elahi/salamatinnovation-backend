import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { createPaginatedResult } from '../../common/pagination/paginated-result.interface.js';
import type { PaginationDto } from '../../common/pagination/pagination.dto.js';
import {
  fromCalendarDate,
  toCalendarDate,
} from '../../common/time/calendar-date.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { assertDepartments, links, refSelect } from './audience.js';
import type {
  CreateHolidayDto,
  FromToDto,
  HolidayDto,
  UpdateHolidayDto,
} from './dto/communications.dto.js';
import { occurrences } from './holiday-dates.js';

const MAX_DAYS = 731;
const include = { departments: refSelect } satisfies Prisma.HolidayInclude;
type Row = Prisma.HolidayGetPayload<{ include: typeof include }>;

@Injectable()
export class HolidaysService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: PaginationDto) {
    const search = query.search?.trim();
    const where: Prisma.HolidayWhereInput = search
      ? { name: { contains: search, mode: 'insensitive' } }
      : {};
    const [rows, total] = await Promise.all([
      this.prisma.holiday.findMany({
        where,
        include,
        orderBy: [{ startDate: query.sortOrder }, { id: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.holiday.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  /** Each time a holiday falls in the period, repeated ones included. */
  async calendar({ from, to }: FromToDto): Promise<HolidayDto[]> {
    const length = +fromCalendarDate(to) - +fromCalendarDate(from);
    if (length < 0 || length > MAX_DAYS * 86_400_000) {
      throw new BadRequestException('to must be within 2 years after from.');
    }
    const rows = await this.prisma.holiday.findMany({
      where: {
        startDate: { lte: fromCalendarDate(to) },
        OR: [
          { endDate: { gte: fromCalendarDate(from) } },
          { repeatsYearly: true },
        ],
      },
      include,
    });
    return rows
      .flatMap((row) =>
        occurrences(row, from, to).map(({ start, end }) => ({
          ...toDto(row),
          startDate: start,
          endDate: end,
        })),
      )
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }

  async findById(id: string): Promise<HolidayDto> {
    return toDto(await this.load(id));
  }

  create(dto: CreateHolidayDto): Promise<HolidayDto> {
    return this.save(null, dto);
  }

  async update(id: string, dto: UpdateHolidayDto): Promise<HolidayDto> {
    return this.save(await this.load(id), dto);
  }

  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.holiday.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  private save(before: Row | null, dto: UpdateHolidayDto): Promise<HolidayDto> {
    const startDate = dto.startDate ?? toCalendarDate(before!.startDate);
    const endDate =
      dto.endDate ?? (before ? toCalendarDate(before.endDate) : startDate);
    const length = +fromCalendarDate(endDate) - +fromCalendarDate(startDate);
    if (length < 0 || length >= 365 * 86_400_000) {
      throw new BadRequestException(
        'endDate must be on or after startDate, within a year.',
      );
    }
    return this.prisma.$transaction(async (tx) => {
      await assertDepartments(tx, dto.departmentIds);
      const data = {
        name: dto.name!,
        startDate: fromCalendarDate(startDate),
        endDate: fromCalendarDate(endDate),
        repeatsYearly: dto.repeatsYearly,
        payMultiplier: dto.payMultiplier,
        description: dto.description,
        departments: links(dto.departmentIds, !before),
      };
      const saved = before
        ? await tx.holiday.update({ where: { id: before.id }, data, include })
        : await tx.holiday.create({ data, include });
      await this.record(tx, before, saved);
      return toDto(saved);
    });
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.holiday.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('Holiday not found.');
    return row;
  }

  private record(
    tx: Prisma.TransactionClient,
    before: Row | null,
    after: Row | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.Holiday,
        entityId: row.id,
        entityLabel: row.name,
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
}

const toDto = (row: Row) => ({
  id: row.id,
  name: row.name,
  startDate: toCalendarDate(row.startDate),
  endDate: toCalendarDate(row.endDate),
  repeatsYearly: row.repeatsYearly,
  payMultiplier: row.payMultiplier.toString(),
  departments: row.departments,
  description: row.description,
});

const snapshot = (row: Row): AuditSnapshot => ({
  name: row.name,
  startDate: toCalendarDate(row.startDate),
  endDate: toCalendarDate(row.endDate),
  repeatsYearly: row.repeatsYearly,
  payMultiplier: row.payMultiplier.toString(),
  description: row.description,
  departments: row.departments.map((d) => d.name),
});
