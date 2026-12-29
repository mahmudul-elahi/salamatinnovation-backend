import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditAction,
  PayBase,
  type PayComponent,
  PayComponentKind,
  type Prisma,
} from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { moneyText } from '../../common/validation/money.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import type { ComponentValue } from './payroll-calculator.js';
import type {
  ComponentValueDto,
  SetComponentValueDto,
  CreatePayComponentDto,
  PayComponentDto,
  UpdatePayComponentDto,
} from './payroll.dto.js';

type Tx = Prisma.TransactionClient;

/** Allowances and deductions (Laravel beneficiaries and their values). */
@Injectable()
export class PayComponentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<PayComponentDto[]> {
    const rows = await this.prisma.payComponent.findMany({
      orderBy: [{ kind: 'asc' }, { name: 'asc' }],
    });
    return rows.map(componentDto);
  }

  create(dto: CreatePayComponentDto): Promise<PayComponentDto> {
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.payComponent.create({ data: dto });
      await this.record(tx, null, saved);
      return componentDto(saved);
    });
  }

  async update(
    id: string,
    dto: UpdatePayComponentDto,
  ): Promise<PayComponentDto> {
    const before = await this.load(id);
    check({ ...before, kind: dto.kind ?? before.kind });
    return this.prisma.$transaction(async (tx) => {
      const saved = await tx.payComponent.update({ where: { id }, data: dto });
      await this.record(tx, before, saved);
      return componentDto(saved);
    });
  }

  /** Payslips keep their lines. */
  async remove(id: string): Promise<void> {
    const before = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.payComponent.delete({ where: { id } });
      await this.record(tx, before, null);
    });
  }

  async setValues(values: SetComponentValueDto[]): Promise<PayComponentDto[]> {
    const ids = values.map((v) => v.componentId);
    if (new Set(ids).size !== ids.length) {
      throw new BadRequestException(
        'componentId: each must exist, and be there once.',
      );
    }
    const resolved = await this.resolve(
      values.filter((v): v is ComponentValueDto => v.amount !== null),
    );
    const byId = new Map(resolved.map((v) => [v.componentId, v]));
    const rows = await this.prisma.payComponent.findMany();
    await this.prisma.$transaction(async (tx) => {
      for (const before of rows) {
        const value = byId.get(before.id);
        const saved = await tx.payComponent.update({
          where: { id: before.id },
          data: {
            amount: value?.amount.toString() ?? null,
            base: value?.base ?? PayBase.FIXED,
          },
        });
        await this.record(tx, before, saved);
      }
    });
    return this.list();
  }

  /** The saved values of active components. */
  async defaults(): Promise<PayComponentDto[]> {
    return (await this.list()).filter((c) => c.isActive && c.amount !== null);
  }

  /** The values sent, checked; or the saved ones. */
  async resolve(values?: ComponentValueDto[]): Promise<ComponentValue[]> {
    if (!values) {
      return (await this.defaults()).map((c) => ({
        componentId: c.id,
        name: c.name,
        kind: c.kind,
        base: c.base,
        amount: c.amount!,
      }));
    }
    const ids = values.map((v) => v.componentId);
    const rows = await this.prisma.payComponent.findMany({
      where: { id: { in: ids } },
    });
    if (rows.length !== ids.length) {
      throw new BadRequestException(
        'componentId: each must exist, and be there once.',
      );
    }
    return values.map(({ componentId, amount, base = PayBase.FIXED }) => {
      const { name, kind } = rows.find((row) => row.id === componentId)!;
      check({ name, kind, base, amount });
      return { componentId, name, kind, base, amount };
    });
  }

  private async load(id: string): Promise<PayComponent> {
    const row = await this.prisma.payComponent.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Allowance or deduction not found.');
    return row;
  }

  private record(
    tx: Tx,
    before: PayComponent | null,
    after: PayComponent | null,
  ): Promise<void> {
    const row = (after ?? before)!;
    return this.audit.record(
      {
        entityType: AuditEntity.PayComponent,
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

function check(value: {
  name: string;
  kind: PayComponentKind;
  base: PayBase;
  amount: { toString(): string } | null;
}): void {
  if (value.base === PayBase.FIXED) return;
  if (Number(value.amount) > 100) {
    throw new BadRequestException(`${value.name}: at most 100 percent.`);
  }
  if (
    value.base === PayBase.PERCENT_GROSS &&
    value.kind === PayComponentKind.ALLOWANCE
  ) {
    throw new BadRequestException(
      `${value.name}: an allowance is part of the gross, so it cannot be a percentage of it.`,
    );
  }
}

export const componentDto = (row: PayComponent): PayComponentDto => ({
  id: row.id,
  name: row.name,
  kind: row.kind,
  description: row.description,
  isActive: row.isActive,
  base: row.base,
  amount: moneyText(row.amount),
});

const snapshot = (row: PayComponent): AuditSnapshot => ({
  name: row.name,
  kind: row.kind,
  description: row.description,
  isActive: row.isActive,
  base: row.base,
  amount: moneyText(row.amount),
});
