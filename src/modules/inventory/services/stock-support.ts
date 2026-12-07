import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  ApprovalStatus,
  type Prisma,
  type SerialStatus,
  type TrackingMode,
} from '@prisma/client';
import { hasPermission } from '../../../common/authorization/can-grant.js';
import {
  fromCalendarDate,
  todayIn,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { COMPANY_SETTINGS } from '../../settings/definitions/company.settings.js';
import { INVENTORY_SETTINGS } from '../../settings/definitions/inventory.settings.js';
import { SettingsService } from '../../settings/settings.service.js';
import {
  isValidSerial,
  normalizeSerial,
  SERIAL_RULE,
} from '../ledger/serials.js';

export interface VariantInfo {
  id: string;
  sku: string;
  tracking: TrackingMode;
}

export interface UnitInfo {
  id: string;
  serial: string;
  variantId: string;
  branchId: string | null;
  status: SerialStatus;
  mrp: Prisma.Decimal | null;
}

export interface BranchInfo {
  id: string;
  code: string;
}

/** Words for a document's status in messages. */
export const STATUS_TEXT: Record<ApprovalStatus, string> = {
  DRAFT: 'a draft',
  APPROVED: 'already approved',
  CANCELLED: 'cancelled',
};

/**
 * What transfers and adjustments share: the document date, the branches,
 * variants and units their lines name, stock checks while drafting, and
 * the row lock that lets only one approval or cancellation through.
 */
@Injectable()
export class StockSupport {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  costsVisible(user: AuthenticatedUser): boolean {
    return hasPermission(user, 'inventory:costs');
  }

  /** The date sent (not in the future), or today, as a DATE column holds it. */
  async documentDate(day?: string): Promise<Date> {
    const { timeZone } = await this.settings.get(COMPANY_SETTINGS);
    const today = todayIn(timeZone);
    if (!day) return today;
    const date = fromCalendarDate(day);
    if (date > today) {
      throw new BadRequestException('date cannot be in the future.');
    }
    return date;
  }

  async allowNegativeStock(): Promise<boolean> {
    return (await this.settings.get(INVENTORY_SETTINGS)).allowNegativeStock;
  }

  /** A branch the user works in, chosen or the selected one. */
  async ownBranch(
    scope: BranchScope,
    branchId: string | undefined,
    field: string,
  ): Promise<BranchInfo> {
    const id = branchId ?? scope.require();
    if (!scope.canAccess(id)) {
      throw new ForbiddenException(`You do not work in the ${field} branch.`);
    }
    return this.activeBranch(id, field);
  }

  async activeBranch(id: string, field: string): Promise<BranchInfo> {
    const branch = await this.prisma.branch.findFirst({
      where: { id, isActive: true },
      select: { id: true, code: true },
    });
    if (!branch) {
      throw new BadRequestException(
        `The ${field} branch is not an active branch.`,
      );
    }
    return branch;
  }

  /** Variants of products that are not deleted, or a 400 naming the line. */
  async variants(
    lines: { variantId: string; label: string }[],
  ): Promise<Map<string, VariantInfo>> {
    const ids = [...new Set(lines.map((l) => l.variantId))];
    const rows = await this.prisma.productVariant.findMany({
      where: { id: { in: ids }, product: { deletedAt: null } },
      select: { id: true, sku: true, product: { select: { tracking: true } } },
    });
    const map = new Map(
      rows.map((r) => [
        r.id,
        { id: r.id, sku: r.sku, tracking: r.product.tracking },
      ]),
    );
    const missing = lines.find((l) => !map.has(l.variantId));
    if (missing) {
      throw new BadRequestException(
        `${missing.label}: variant ${missing.variantId} not found.`,
      );
    }
    return map;
  }

  /** Units by id and by serial number (normalized), as found. */
  async units(
    ids: string[],
    serials: string[],
  ): Promise<{ byId: Map<string, UnitInfo>; bySerial: Map<string, UnitInfo> }> {
    const rows =
      ids.length || serials.length
        ? await this.prisma.serialUnit.findMany({
            where: { OR: [{ id: { in: ids } }, { serial: { in: serials } }] },
            select: {
              id: true,
              serial: true,
              variantId: true,
              branchId: true,
              status: true,
              mrp: true,
            },
          })
        : [];
    return {
      byId: new Map(rows.map((r) => [r.id, r])),
      bySerial: new Map(rows.map((r) => [r.serial, r])),
    };
  }

  /** A typed serial number, normalized, or a 400. */
  serial(value: string, label: string): string {
    const serial = normalizeSerial(value);
    if (!isValidSerial(serial)) {
      throw new BadRequestException(`${label}: ${SERIAL_RULE}.`);
    }
    return serial;
  }

  /**
   * Units the branch holds of each variant, to refuse a draft that asks for
   * more (the approval checks again, under lock).
   */
  async checkCounts(
    branch: BranchInfo,
    wanted: Map<string, number>,
    variants: Map<string, VariantInfo>,
  ): Promise<void> {
    if (wanted.size === 0 || (await this.allowNegativeStock())) return;
    const levels = await this.prisma.stockLevel.findMany({
      where: { branchId: branch.id, variantId: { in: [...wanted.keys()] } },
      select: { variantId: true, quantity: true },
    });
    const held = new Map(levels.map((l) => [l.variantId, l.quantity]));
    for (const [variantId, quantity] of wanted) {
      const have = held.get(variantId) ?? 0;
      if (have < quantity) {
        throw new BadRequestException(
          `Only ${Math.max(have, 0)} of ${variants.get(variantId)!.sku} in stock at ${branch.code}; ${quantity} asked for.`,
        );
      }
    }
  }

  /**
   * Locks a document row and returns its status; null when it is gone.
   * Only `stock_transfers` and `stock_adjustments` are allowed here.
   */
  async lockStatus(
    tx: Prisma.TransactionClient,
    table: 'stock_transfers' | 'stock_adjustments',
    id: string,
  ): Promise<ApprovalStatus | null> {
    const rows =
      table === 'stock_transfers'
        ? await tx.$queryRaw<{ status: ApprovalStatus }[]>`
            SELECT "status" FROM "stock_transfers" WHERE "id" = ${id} FOR UPDATE`
        : await tx.$queryRaw<{ status: ApprovalStatus }[]>`
            SELECT "status" FROM "stock_adjustments" WHERE "id" = ${id} FOR UPDATE`;
    return rows[0]?.status ?? null;
  }

  /** Users recorded on a document (who handed over, who received). */
  async activeUser(
    id: string,
    field: string,
  ): Promise<{ id: string; name: string }> {
    const user = await this.prisma.user.findFirst({
      where: { id, deletedAt: null, isActive: true },
      select: { id: true, name: true },
    });
    if (!user) throw new BadRequestException(`${field}: user not found.`);
    return user;
  }
}
