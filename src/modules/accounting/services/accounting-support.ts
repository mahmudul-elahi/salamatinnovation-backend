import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import {
  fromCalendarDate,
  todayIn,
} from '../../../common/time/calendar-date.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { COMPANY_SETTINGS } from '../../settings/definitions/company.settings.js';
import { SettingsService } from '../../settings/settings.service.js';

/** The branches a report covers: one, a list, or every branch. */
export type BranchFilter = { all: true } | { all: false; ids: string[] };

/**
 * What the accounting services share: the business day, the branches a
 * read covers, and the period filters.
 */
@Injectable()
export class AccountingSupport {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  async today(): Promise<Date> {
    const { timeZone } = await this.settings.get(COMPANY_SETTINGS);
    return todayIn(timeZone);
  }

  /** The date sent (not in the future), or today, as a DATE column holds it. */
  async documentDate(day?: string): Promise<Date> {
    const today = await this.today();
    if (!day) return today;
    const date = fromCalendarDate(day);
    if (date > today) {
      throw new BadRequestException('date cannot be in the future.');
    }
    return date;
  }

  /**
   * The branch asked for (if the user works in it), else the selected
   * one, else every branch the user works in.
   */
  branches(scope: BranchScope, branchId?: string): BranchFilter {
    if (branchId) {
      if (!scope.canAccess(branchId)) {
        throw new ForbiddenException('You do not work in this branch.');
      }
      return { all: false, ids: [branchId] };
    }
    if (scope.branchId) return { all: false, ids: [scope.branchId] };
    if (scope.hasAllAccess) return { all: true };
    return { all: false, ids: [...(scope.accessible as readonly string[])] };
  }

  /** The filter as a Prisma `where` fragment on `branchId`. */
  static where(filter: BranchFilter): { branchId?: { in: string[] } } {
    return filter.all ? {} : { branchId: { in: filter.ids } };
  }

  /** The filter as SQL on a table alias's "branchId" (always true for all). */
  static sql(filter: BranchFilter, alias: string): Prisma.Sql {
    if (filter.all) return Prisma.sql`TRUE`;
    if (filter.ids.length === 0) return Prisma.sql`FALSE`;
    return Prisma.sql`${Prisma.raw(`${alias}."branchId"`)} IN (${Prisma.join(filter.ids)})`;
  }

  /** `from`/`to` checked and turned into DATE values. */
  static period(query: { from?: string; to?: string }): {
    from: Date | null;
    to: Date | null;
  } {
    const from = query.from ? fromCalendarDate(query.from) : null;
    const to = query.to ? fromCalendarDate(query.to) : null;
    if (from && to && from > to) {
      throw new BadRequestException('from must be on or before to.');
    }
    return { from, to };
  }

  /** A contact that is not deleted. */
  async contact(id: string) {
    const contact = await this.prisma.contact.findFirst({
      where: { id, deletedAt: null },
      select: {
        id: true,
        name: true,
        businessName: true,
        phone: true,
        isCustomer: true,
        isSupplier: true,
        isUsedSeller: true,
      },
    });
    if (!contact) throw new NotFoundException('Contact not found.');
    return contact;
  }
}
