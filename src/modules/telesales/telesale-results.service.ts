import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type TelesaleResult } from '@prisma/client';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import type { Plain } from '../../common/types/plain.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { isUniqueViolation } from '../catalog/prisma-errors.js';
import type {
  CreateTelesaleResultDto,
  TelesaleResultDto,
  TelesaleResultQueryDto,
  UpdateTelesaleResultDto,
} from './telesales.dto.js';

/** The results a call can have: Shop Visit, Follow Up… */
@Injectable()
export class TelesaleResultsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: TelesaleResultQueryDto,
  ): Promise<PaginatedResult<TelesaleResultDto>> {
    const search = query.search?.trim();
    const where = {
      isActive: query.onlyActive ? true : undefined,
      name: search
        ? ({ contains: search, mode: 'insensitive' } as const)
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.telesaleResult.findMany({
        where,
        orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.telesaleResult.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(id: string): Promise<TelesaleResultDto> {
    return toDto(await this.load(id));
  }

  create(dto: Plain<CreateTelesaleResultDto>): Promise<TelesaleResultDto> {
    return this.save(dto);
  }

  async update(
    id: string,
    dto: Plain<UpdateTelesaleResultDto>,
  ): Promise<TelesaleResultDto> {
    return this.save(dto, await this.load(id));
  }

  async remove(id: string): Promise<void> {
    const row = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      if (
        (await tx.telesale.count({
          where: { resultId: id, deletedAt: null },
        })) > 0
      ) {
        throw new ConflictException(
          `Calls have the result ${row.name}; switch it off instead.`,
        );
      }
      // Only deleted calls still have it, and nothing shows or restores them.
      await tx.telesale.updateMany({
        where: { resultId: id },
        data: { resultId: null },
      });
      await tx.telesaleResult.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.TelesaleResult,
          entityId: id,
          entityLabel: row.name,
          action: AuditAction.DELETED,
          before: snapshot(row),
        },
        tx,
      );
    });
  }

  private async save(
    dto: Plain<UpdateTelesaleResultDto>,
    current?: TelesaleResult,
  ): Promise<TelesaleResultDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const row = current
          ? await tx.telesaleResult.update({
              where: { id: current.id },
              data: { ...dto },
            })
          : await tx.telesaleResult.create({
              data: { ...dto, name: dto.name! },
            });
        await this.audit.record(
          {
            entityType: AuditEntity.TelesaleResult,
            entityId: row.id,
            entityLabel: row.name,
            action: current ? AuditAction.UPDATED : AuditAction.CREATED,
            before: current && snapshot(current),
            after: snapshot(row),
          },
          tx,
        );
        return toDto(row);
      });
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
      throw new ConflictException(`There is a result named ${dto.name}.`);
    }
  }

  private async load(id: string): Promise<TelesaleResult> {
    const row = await this.prisma.telesaleResult.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Result not found.');
    return row;
  }
}

const snapshot = ({ name, color, sortOrder, isActive }: TelesaleResult) => ({
  name,
  color,
  sortOrder,
  isActive,
});

const toDto = (row: TelesaleResult): TelesaleResultDto => ({
  id: row.id,
  ...snapshot(row),
});
