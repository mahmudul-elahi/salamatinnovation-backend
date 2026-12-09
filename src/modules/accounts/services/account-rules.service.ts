import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type Prisma } from '@prisma/client';
import {
  assertCanGrant,
  hasPermission,
} from '../../../common/authorization/can-grant.js';
import type { Permission } from '../../../common/constants/permissions.constants.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import type { Env } from '../../../config/env.schema.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { MailService } from '../../../infrastructure/mail/mail.service.js';
import { PASSWORD_SETUP_TOKEN_TTL_MS } from '../../auth/auth.constants.js';
import { PasswordService } from '../../auth/services/password.service.js';
import type { AuditEntityType } from '../../audit/audit.constants.js';
import { AuditService } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { UsersService } from '../../users/users.service.js';
import { EmailTemplatesService } from '../../email-templates/email-templates.service.js';
import { ACCOUNT_INVITE_EMAIL } from '../mail/account-invite.mail.js';

/**
 * Rules shared by everything that creates or edits sign-in accounts
 * (employees, and accounts without an employee profile):
 * - no escalation: you give only roles whose permissions you hold, and
 *   manage only accounts whose permissions you hold;
 * - branches: you assign only branches you have access to, and an edit
 *   keeps the branches you cannot see;
 * - one account per email, deleted accounts included;
 * - new accounts get an emailed link to set their password.
 */
@Injectable()
export class AccountRulesService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly mail: MailService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
    private readonly templates: EmailTemplatesService,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true }).replace(/\/+$/, '');
  }

  /** The permission names a role holds; 400 if there is no such role. */
  async rolePermissions(roleId: string): Promise<string[]> {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: {
        permissions: { select: { permission: { select: { name: true } } } },
        apiClient: { select: { id: true } },
      },
    });
    if (!role || role.apiClient) {
      throw new BadRequestException('Role not found.');
    }
    return role.permissions.map((rp) => rp.permission.name);
  }

  /** The actor may give this role: they hold every permission on it. */
  async assertCanGiveRole(
    actor: AuthenticatedUser,
    roleId: string,
  ): Promise<void> {
    assertCanGrant(actor, await this.rolePermissions(roleId));
  }

  async assertBranchesAssignable(
    scope: BranchScope,
    branchIds: readonly string[],
  ): Promise<void> {
    if (branchIds.some((id) => !scope.canAccess(id))) {
      throw new ForbiddenException(
        'You can only assign branches you have access to.',
      );
    }
    // Otherwise the account would vanish from the actor's own view.
    if (!scope.hasAllAccess && branchIds.length === 0) {
      throw new BadRequestException('Assign at least one of your branches.');
    }
    const active = await this.prisma.branch.count({
      where: { id: { in: [...branchIds] }, isActive: true },
    });
    if (active !== new Set(branchIds).size) {
      throw new BadRequestException('Every branch must exist and be active.');
    }
  }

  /**
   * The new branch list, plus any current branches outside the actor's own
   * access: a branch manager edits their branches without removing the
   * account from branches they cannot see.
   */
  async mergeOutOfScopeBranches(
    scope: BranchScope,
    userId: string,
    requested: readonly string[],
  ): Promise<string[]> {
    if (scope.hasAllAccess) return [...requested];
    const current = await this.prisma.userBranch.findMany({
      where: { userId },
      select: { branchId: true },
    });
    const hidden = current
      .map((b) => b.branchId)
      .filter((branchId) => !scope.canAccess(branchId));
    return [...new Set([...requested, ...hidden])];
  }

  /** Replaces the account's branches with `branchIds`, inside the transaction. */
  async replaceBranches(
    tx: Prisma.TransactionClient,
    userId: string,
    branchIds: readonly string[],
  ): Promise<void> {
    await tx.userBranch.deleteMany({
      where: { userId, branchId: { notIn: [...branchIds] } },
    });
    await tx.userBranch.createMany({
      data: branchIds.map((branchId) => ({ userId, branchId })),
      skipDuplicates: true,
    });
  }

  async assertEmailFree(email: string): Promise<void> {
    const existing = await this.users.findByEmail(email);
    if (!existing) return;
    if (existing.deletedAt) {
      const isEmployee =
        (await this.prisma.employee.count({
          where: { userId: existing.id },
        })) > 0;
      throw new ConflictException(
        isEmployee
          ? 'This email belongs to a deleted employee. Restore them instead (list them with GET /employees?deleted=true).'
          : 'This email belongs to a deleted account. Restore it instead (list them with GET /users?deleted=true).',
      );
    }
    throw new ConflictException('An account with this email already exists.');
  }

  /**
   * Emails a single-use link to set the password, and records that it was
   * sent on the account's audit trail.
   */
  async sendInvite(
    user: { id: string; email: string; name: string },
    entry: { entityType: AuditEntityType; label: string },
  ): Promise<void> {
    const token = await this.passwords.createSetupToken(user.email);
    await this.mail.send(
      user.email,
      await this.templates.render(ACCOUNT_INVITE_EMAIL, {
        name: user.name,
        setup_url: `${this.appUrl}/set-password?token=${encodeURIComponent(token)}`,
        expires_days: PASSWORD_SETUP_TOKEN_TTL_MS / (24 * 60 * 60_000),
      }),
      { sensitive: true },
    );
    await this.audit.record({
      entityType: entry.entityType,
      entityId: user.id,
      entityLabel: entry.label,
      action: AuditAction.INVITE_SENT,
    });
  }
}

/** 403 unless the actor holds the permission, naming what it is needed for. */
export function requirePermission(
  actor: AuthenticatedUser,
  permission: Permission,
  action: string,
): void {
  if (!hasPermission(actor, permission)) {
    throw new ForbiddenException(
      `You need the ${permission} permission to ${action}.`,
    );
  }
}

/** Accounts in branches the user may access (all for all-access users). */
export function userAccessScope(scope: BranchScope): Prisma.UserWhereInput {
  if (scope.hasAllAccess) return {};
  return {
    branches: {
      some: { branchId: { in: [...(scope.accessible as string[])] } },
    },
  };
}

/** Lists narrow to the selected branch (X-Branch-Id) when there is one. */
export function userListScope(scope: BranchScope): Prisma.UserWhereInput {
  if (scope.branchId) {
    return { branches: { some: { branchId: scope.branchId } } };
  }
  return userAccessScope(scope);
}

/** The permission names an account holds through its role. */
export function rolePermissionNames(
  role: { permissions: { permission: { name: string } }[] } | null,
): string[] {
  return role?.permissions.map((rp) => rp.permission.name) ?? [];
}
