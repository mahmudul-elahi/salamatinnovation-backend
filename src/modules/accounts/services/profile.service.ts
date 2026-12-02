import { Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import {
  listTimeZones,
  utcOffset,
} from '../../../common/time/calendar-date.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { ProfileDto } from '../../auth/dto/auth-response.dto.js';
import { AuthService } from '../../auth/services/auth.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import { formatEmployeeCode } from '../../employees/employee-row.js';
import { UsersService } from '../../users/users.service.js';
import type { TimeZoneDto, UpdateOwnProfileDto } from '../dto/profile.dto.js';
import { AccountRulesService } from './account-rules.service.js';

/**
 * The signed-in person's own profile (Laravel profile, profile/timezone):
 * name, email, phone, title and time zone. Needs no permission; works for
 * every account, the super admin included.
 */
@Injectable()
export class ProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly accounts: AccountRulesService,
    private readonly audit: AuditService,
    private readonly auth: AuthService,
  ) {}

  async update(
    actor: AuthenticatedUser,
    dto: UpdateOwnProfileDto,
  ): Promise<ProfileDto> {
    const before = await this.loadOwn(actor);
    if (dto.email && dto.email !== before.email) {
      await this.accounts.assertEmailFree(dto.email);
    }

    await this.prisma.$transaction(async (tx) => {
      const after = await tx.user.update({
        where: { id: actor.id },
        data: {
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          title: dto.title,
        },
      });
      await this.audit.record(
        {
          ...auditTarget(before),
          action: AuditAction.UPDATED,
          before: contactSnapshot(before),
          after: contactSnapshot(after),
        },
        tx,
      );
    });
    // Name and email are in the cached sign-in profile.
    await this.users.invalidateAuthCache(actor.id);
    return this.auth.getProfile(actor.id);
  }

  /** Sets the time zone dates are shown in; null goes back to the default. */
  async setTimezone(
    actor: AuthenticatedUser,
    timezone: string | null,
  ): Promise<ProfileDto> {
    await this.loadOwn(actor);
    await this.prisma.user.update({
      where: { id: actor.id },
      data: { timezone },
    });
    return this.auth.getProfile(actor.id);
  }

  /** Every IANA time zone, alphabetically, with today's UTC offset. */
  timezones(): TimeZoneDto[] {
    const now = new Date();
    return listTimeZones().map((zone) => {
      const offset = utcOffset(zone, now);
      return { value: zone, label: `(UTC${offset}) ${zone}`, offset };
    });
  }

  private async loadOwn(actor: AuthenticatedUser) {
    const user = await this.prisma.user.findFirst({
      where: { id: actor.id, deletedAt: null },
      include: { employee: { select: { employeeNo: true } } },
    });
    if (!user) {
      throw new NotFoundException('User profile not found.');
    }
    return user;
  }
}

/** Own changes land on the employee's history if there is one. */
function auditTarget(user: {
  id: string;
  name: string;
  email: string;
  employee: { employeeNo: number } | null;
}) {
  return user.employee
    ? {
        entityType: AuditEntity.Employee,
        entityId: user.id,
        entityLabel: `${formatEmployeeCode(user.employee.employeeNo)} ${user.name}`,
      }
    : {
        entityType: AuditEntity.User,
        entityId: user.id,
        entityLabel: user.email,
      };
}

function contactSnapshot(user: {
  name: string;
  email: string;
  phone: string | null;
  title: string | null;
}) {
  return {
    name: user.name,
    email: user.email,
    phone: user.phone,
    title: user.title,
  };
}
