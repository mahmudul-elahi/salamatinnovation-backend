import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type LeaveType, type Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { typeDto } from './allowances.service.js';
import type {
  CreateLeaveTypeDto,
  LeaveTypeDto,
  UpdateLeaveTypeDto,
} from './dto/leave.dto.js';

@Injectable()
export class LeaveTypesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<LeaveTypeDto[]> {
    const rows = await this.prisma.leaveType.findMany({
      orderBy: { name: 'asc' },
    });
    return rows.map(typeDto);
  }

  create(dto: CreateLeaveTypeDto): Promise<LeaveTypeDto> {
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.leaveType.create({ data: dto });
      await this.record(tx, null, saved);
      return typeDto(saved);
    });
  }

  async update(id: string, dto: UpdateLeaveTypeDto): Promise<LeaveTypeDto> {
    const before = await this.load(id);
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.leaveType.update({
        where: { id },
        data: dto,
      });
      await this.record(tx, before, saved);
      return typeDto(saved);
    });
  }

  /** Types nobody asked for; what was granted goes too. */
  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    const used = await this.prisma.leaveRequest.count({
      where: { leaveTypeId: id },
    });
    if (used > 0) {
      throw new ConflictException(
        `${used} leave request(s) use this type. Disable it instead.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.leaveType.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  async load(id: string): Promise<LeaveType> {
    const row = await this.prisma.leaveType.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Leave type not found.');
    return row;
  }

  private record(
    tx: Prisma.TransactionClient,
    before: LeaveType | null,
    after: LeaveType | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.LeaveType,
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

const snapshot = (row: LeaveType): AuditSnapshot => ({
  name: row.name,
  isPaid: row.isPaid,
  accrual: row.accrual,
  days: row.days.toString(),
  carryForward: row.carryForward,
  prorate: row.prorate,
  isEnabled: row.isEnabled,
});
