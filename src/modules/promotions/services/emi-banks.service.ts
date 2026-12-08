import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { Decimal } from 'decimal.js';
import { moneyText } from '../../../common/validation/money.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import { isUniqueViolation } from '../../catalog/prisma-errors.js';
import type {
  CreateEmiBankDto,
  EmiBankDto,
  EmiBankPlansDto,
  UpdateEmiBankDto,
} from '../dto/emi.dto.js';
import { emiPlan } from '../emi-math.js';
import { PromotionImages } from '../promotion-images.js';

const include = {
  tenures: { orderBy: { months: 'asc' } },
} satisfies Prisma.EmiBankInclude;
type Row = Prisma.EmiBankGetPayload<{ include: typeof include }>;

const LOGO = { field: 'logoFileId', label: 'Logo', maxEdge: 320 };

@Injectable()
export class EmiBanksService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly images: PromotionImages,
  ) {}

  async list(): Promise<EmiBankDto[]> {
    const rows = await this.prisma.emiBank.findMany({
      include,
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => this.toDto(row));
  }

  /** What customers can choose, worked out for a price when given. */
  async plans(amount?: string): Promise<EmiBankPlansDto[]> {
    const rows = await this.prisma.emiBank.findMany({
      where: { isActive: true, tenures: { some: { isActive: true } } },
      include,
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => ({
      bank: row.name,
      logoUrl: this.images.url(row.logoFileId),
      plans: row.tenures
        .filter((t) => t.isActive)
        .map(({ months, chargeRate }) => ({
          months,
          chargeRate: moneyText(chargeRate)!,
          ...(amount
            ? emiPlan(
                new Decimal(amount),
                months,
                new Decimal(chargeRate.toString()),
              )
            : { total: null, monthly: null }),
        })),
    }));
  }

  async findById(id: string): Promise<EmiBankDto> {
    return this.toDto(await this.load(id));
  }

  async create({ tenures, ...dto }: CreateEmiBankDto): Promise<EmiBankDto> {
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const created = await tx.emiBank.create({
          data: { ...dto, tenures: { create: tenures } },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.EmiBank,
            entityId: created.id,
            entityLabel: created.name,
            action: AuditAction.CREATED,
            after: snapshot(created),
          },
          tx,
        );
        return created;
      }),
    );
    return this.toDto(row);
  }

  async update(
    id: string,
    { tenures, ...dto }: UpdateEmiBankDto,
  ): Promise<EmiBankDto> {
    const current = await this.load(id);
    const row = await this.unique(() =>
      this.prisma.$transaction(async (tx) => {
        const updated = await tx.emiBank.update({
          where: { id },
          data: {
            ...dto,
            ...(tenures && { tenures: { deleteMany: {}, create: tenures } }),
          },
          include,
        });
        await this.audit.record(
          {
            entityType: AuditEntity.EmiBank,
            entityId: id,
            entityLabel: updated.name,
            action: AuditAction.UPDATED,
            before: snapshot(current),
            after: snapshot(updated),
          },
          tx,
        );
        return updated;
      }),
    );
    return this.toDto(row);
  }

  async remove(id: string): Promise<void> {
    const current = await this.load(id);
    await this.prisma.$transaction(async (tx) => {
      await tx.emiBank.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.EmiBank,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.DELETED,
          before: snapshot(current),
        },
        tx,
      );
    });
    await this.images.delete(current.logoFileId);
  }

  async setLogo(id: string, buffer: Buffer | null): Promise<EmiBankDto> {
    const current = await this.load(id);
    const row = await this.images.replace(
      { type: AuditEntity.EmiBank, id, label: current.name },
      LOGO,
      buffer,
      current.logoFileId,
      (tx, logoFileId) =>
        tx.emiBank.update({ where: { id }, data: { logoFileId }, include }),
    );
    return this.toDto(row);
  }

  private async load(id: string): Promise<Row> {
    const row = await this.prisma.emiBank.findUnique({
      where: { id },
      include,
    });
    if (!row) throw new NotFoundException('EMI bank not found.');
    return row;
  }

  private async unique<T>(save: () => Promise<T>): Promise<T> {
    try {
      return await save();
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new ConflictException('A bank with this name already exists.');
      }
      throw err;
    }
  }

  private toDto(row: Row): EmiBankDto {
    return {
      id: row.id,
      name: row.name,
      gatewayKey: row.gatewayKey,
      logoUrl: this.images.url(row.logoFileId),
      isActive: row.isActive,
      tenures: row.tenures.map(({ months, chargeRate, isActive }) => ({
        months,
        chargeRate: moneyText(chargeRate)!,
        isActive,
      })),
    };
  }
}

const snapshot = (row: Row): AuditSnapshot => ({
  name: row.name,
  gatewayKey: row.gatewayKey,
  isActive: row.isActive ? 'Yes' : 'No',
  tenures: row.tenures.map(
    (t) =>
      `${t.months} months at ${moneyText(t.chargeRate)}%${t.isActive ? '' : ' (off)'}`,
  ),
});
