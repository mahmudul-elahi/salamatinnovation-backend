import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma, type WarrantyPolicy } from '@prisma/client';
import { createPaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  CreateWarrantyPolicyDto,
  UpdateWarrantyPolicyDto,
  WarrantyPolicyDto,
  WarrantyPolicyListDto,
  WarrantyPolicyQueryDto,
} from '../dto/after-sales.dto.js';

/** The warranties offered, as a list staff keep (new in the frontend). */
@Injectable()
export class WarrantyPoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(query: WarrantyPolicyQueryDto): Promise<WarrantyPolicyListDto> {
    const search = query.search?.trim();
    const where: Prisma.WarrantyPolicyWhereInput = {
      isActive: query.isActive,
      ...(search && { title: { contains: search, mode: 'insensitive' } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.warrantyPolicy.findMany({
        where,
        orderBy: { title: query.sortOrder === 'desc' ? 'desc' : 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.warrantyPolicy.count({ where }),
    ]);
    return createPaginatedResult(rows, total, query.page, query.limit);
  }

  async findById(id: string): Promise<WarrantyPolicyDto> {
    const row = await this.prisma.warrantyPolicy.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Warranty policy not found.');
    return row;
  }

  create(dto: CreateWarrantyPolicyDto): Promise<WarrantyPolicyDto> {
    return this.save(null, (tx) => tx.warrantyPolicy.create({ data: dto }));
  }

  async update(
    id: string,
    dto: UpdateWarrantyPolicyDto,
  ): Promise<WarrantyPolicyDto> {
    const before = await this.findById(id);
    return this.save(before, (tx) =>
      tx.warrantyPolicy.update({ where: { id }, data: dto }),
    );
  }

  async remove(id: string): Promise<void> {
    const before = await this.findById(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.warrantyPolicy.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  private async save(
    before: WarrantyPolicy | null,
    write: (tx: Prisma.TransactionClient) => Promise<WarrantyPolicy>,
  ): Promise<WarrantyPolicy> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const after = await write(tx);
        await this.record(tx, before, after);
        return after;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('A policy with this title already exists.');
      }
      throw err;
    }
  }

  private async record(
    tx: Prisma.TransactionClient,
    before: WarrantyPolicy | null,
    after: WarrantyPolicy | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    await this.audit.record(
      {
        entityType: AuditEntity.WarrantyPolicy,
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
}

const snapshot = ({
  title,
  duration,
  description,
  isActive,
}: WarrantyPolicy) => ({
  title,
  duration,
  description,
  isActive,
});
