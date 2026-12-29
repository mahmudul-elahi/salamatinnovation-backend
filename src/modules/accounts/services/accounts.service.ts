import { randomBytes, randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { hash } from '@node-rs/bcrypt';
import {
  AuditAction,
  type Prisma,
  SessionEndReason,
  UserKind,
} from '@prisma/client';
import { assertCanGrant } from '../../../common/authorization/can-grant.js';
import { toOrderBy } from '../../../common/pagination/order-by.js';
import type { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../../common/pagination/paginated-result.interface.js';
import type { AuthenticatedUser } from '../../../common/types/authenticated-user.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { MfaService } from '../../auth/services/mfa.service.js';
import { SessionService } from '../../auth/services/session.service.js';
import { AuditEntity } from '../../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../../audit/audit.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { formatEmployeeCode } from '../../employees/employee-row.js';
import {
  activeBranchesInclude,
  UsersService,
} from '../../users/users.service.js';
import {
  USER_SORT_FIELDS,
  type CreateUserAccountDto,
  type UpdateUserAccountDto,
  type UserAccountDto,
  type UserListQueryDto,
} from '../dto/user-account.dto.js';
import {
  AccountRulesService,
  rolePermissionNames,
  userAccessScope,
  userListScope,
} from './account-rules.service.js';

/** What every account read loads. */
const accountInclude = {
  role: {
    select: {
      id: true,
      name: true,
      permissions: { select: { permission: { select: { name: true } } } },
    },
  },
  branches: activeBranchesInclude,
  employee: { select: { employeeNo: true } },
} satisfies Prisma.UserInclude;

type AccountRow = Prisma.UserGetPayload<{ include: typeof accountInclude }>;

type AccountState = 'active' | 'deleted';

/** On an account with an employee profile, /users changes only these. */
const NON_EMPLOYEE_FIELDS = new Set(['title', 'kind', 'password']);

/** On your own account, only your contact details. */
const SELF_EDITABLE_FIELDS = new Set(['name', 'email', 'phone', 'title']);

const KIND_LABELS: Record<UserKind, string> = {
  STAFF: 'Staff',
  DIRECTOR: 'Director',
  API_CLIENT: 'API client',
};

/**
 * Sign-in accounts as a whole: every account can
 * be listed, and those without an employee profile (directors, and staff
 * not yet made employees) are created, edited, deleted and restored here.
 * Accounts with an employee profile are managed through /employees; here
 * only their title and kind change. The same rules as for employees apply:
 * branch scope, no escalation, never your own role or status.
 */
@Injectable()
export class AccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly accounts: AccountRulesService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    private readonly mfa: MfaService,
  ) {}

  async list(
    scope: BranchScope,
    query: UserListQueryDto,
  ): Promise<PaginatedResult<UserAccountDto>> {
    const where: Prisma.UserWhereInput = {
      AND: [
        visible(query.deleted ? 'deleted' : 'active'),
        userListScope(scope),
        searchFilter(query.search),
        query.isEmployee === undefined
          ? {}
          : { employee: query.isEmployee ? { isNot: null } : { is: null } },
      ],
      kind: query.kind,
      roleId: query.roleId,
      isActive: query.isActive,
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: accountInclude,
        orderBy: query.sortBy
          ? toOrderBy(query, USER_SORT_FIELDS, 'name')
          : { name: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toAccountDto),
      total,
      query.page,
      query.limit,
    );
  }

  async findById(scope: BranchScope, id: string): Promise<UserAccountDto> {
    return toAccountDto(await this.load(scope, id));
  }

  /**
   * Creates an account without an employee profile and, if it is active,
   * emails a link to set the password.
   * Nobody can sign in to it until then.
   */
  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateUserAccountDto,
    chosenPassword?: string,
  ): Promise<UserAccountDto> {
    const branchIds = dto.branchIds ?? [];
    const isActive = dto.isActive ?? true;
    await this.accounts.assertCanGiveRole(actor, dto.roleId);
    await this.accounts.assertBranchesAssignable(scope, branchIds);
    await this.accounts.assertEmailFree(dto.email);
    // Without one: unknown to anyone, they set a real one from the email link.
    const password = await hash(
      chosenPassword ?? randomBytes(32).toString('base64url'),
    );

    const created = await this.prisma.$transaction(async (tx) => {
      const row = await tx.user.create({
        data: {
          id: randomUUID(),
          email: dto.email,
          name: dto.name,
          phone: dto.phone ?? null,
          title: dto.title ?? null,
          kind: dto.kind ?? UserKind.STAFF,
          password,
          roleId: dto.roleId,
          isActive,
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
        include: accountInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: row.id,
          entityLabel: row.email,
          action: AuditAction.CREATED,
          after: snapshotAccount(row),
        },
        tx,
      );
      return row;
    });

    if (isActive && !chosenPassword) {
      await this.accounts.sendInvite(created, {
        entityType: AuditEntity.User,
        label: created.email,
      });
    }
    return this.findById(scope, created.id);
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateUserAccountDto,
    newPassword?: string,
  ): Promise<UserAccountDto> {
    const current = await this.loadManageable(actor, scope, id);
    const sent = [...sentFields(dto), ...(newPassword ? ['password'] : [])];
    if (current.employee) {
      const employeeFields = sent.filter((f) => !NON_EMPLOYEE_FIELDS.has(f));
      if (employeeFields.length > 0) {
        throw new BadRequestException(
          `This account is an employee: change ${employeeFields.join(', ')} with PATCH /employees/${id}. Only title and kind change here.`,
        );
      }
    }
    if (id === actor.id) {
      const blocked = sent.filter((f) => !SELF_EDITABLE_FIELDS.has(f));
      if (blocked.length > 0) {
        throw new ForbiddenException(
          `You cannot change your own ${blocked.join(', ')}. Ask another administrator.`,
        );
      }
    }
    if (dto.roleId && dto.roleId !== current.roleId) {
      await this.accounts.assertCanGiveRole(actor, dto.roleId);
    }
    let branchIds: string[] | undefined;
    if (dto.branchIds) {
      await this.accounts.assertBranchesAssignable(scope, dto.branchIds);
      branchIds = await this.accounts.mergeOutOfScopeBranches(
        scope,
        id,
        dto.branchIds,
      );
    }
    if (dto.email && dto.email !== current.email) {
      await this.accounts.assertEmailFree(dto.email);
    }
    const deactivating = dto.isActive === false && current.isActive;
    const password = newPassword && (await hash(newPassword));

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          name: dto.name,
          email: dto.email,
          phone: dto.phone,
          title: dto.title,
          kind: dto.kind,
          roleId: dto.roleId,
          isActive: dto.isActive,
          ...(password && { password }),
          ...((deactivating || password) && {
            tokenVersion: { increment: 1 },
          }),
        },
      });
      if (branchIds) {
        await this.accounts.replaceBranches(tx, id, branchIds);
      }
      const after = await tx.user.findUniqueOrThrow({
        where: { id },
        include: accountInclude,
      });
      await this.recordAccountChange(current, after, tx);
      if (password) {
        await this.audit.record(
          {
            entityType: AuditEntity.User,
            entityId: id,
            entityLabel: after.email,
            action: AuditAction.PASSWORD_RESET,
          },
          tx,
        );
      }
    });

    if (deactivating || password) {
      await this.sessions.revokeAll(
        id,
        deactivating
          ? SessionEndReason.ACCOUNT_DEACTIVATED
          : SessionEndReason.PASSWORD_RESET,
      );
    }
    await this.users.invalidateAuthCache(id);
    return this.findById(scope, id);
  }

  /** Emails a new set-password link; earlier links stay valid until they expire. */
  async resendInvite(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    const account = await this.loadManageable(actor, scope, id);
    if (!account.isActive) {
      throw new BadRequestException(
        'The account is inactive. Activate it first.',
      );
    }
    await this.accounts.sendInvite(account, entityOf(account));
  }

  /**
   * Deletes an account without an employee profile: it is deactivated and
   * signed out everywhere at once, and stops appearing in lists. It can be
   * restored.
   */
  async remove(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException('You cannot delete yourself.');
    }
    const account = await this.loadManageable(actor, scope, id);
    assertNotEmployee(account, 'Delete', `DELETE /employees/${id}`);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: {
          deletedAt: new Date(),
          isActive: false,
          tokenVersion: { increment: 1 },
        },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: id,
          entityLabel: account.email,
          action: AuditAction.DELETED,
        },
        tx,
      );
    });
    await this.sessions.revokeAll(id, SessionEndReason.ACCOUNT_DELETED);
    await this.users.invalidateAuthCache(id);
  }

  async restore(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<UserAccountDto> {
    const account = await this.loadManageable(actor, scope, id, 'deleted');
    assertNotEmployee(account, 'Restore', `POST /employees/${id}/restore`);

    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { deletedAt: null, isActive: true },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.User,
          entityId: id,
          entityLabel: account.email,
          action: AuditAction.RESTORED,
        },
        tx,
      );
    });
    await this.users.invalidateAuthCache(id);
    return this.findById(scope, id);
  }

  /**
   * Gives every listed account the role in place of its current one
   * All or nothing: 404 if any account is not
   * in your branches, 403 if any is above you or is yourself.
   */
  async assignRole(
    actor: AuthenticatedUser,
    scope: BranchScope,
    roleId: string,
    userIds: string[],
  ): Promise<{ updated: number }> {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true, name: true, apiClient: { select: { id: true } } },
    });
    if (!role || role.apiClient) {
      throw new NotFoundException('Role not found.');
    }
    if (userIds.includes(actor.id)) {
      throw new ForbiddenException(
        'You cannot change your own role. Ask another administrator.',
      );
    }
    await this.accounts.assertCanGiveRole(actor, roleId);

    const rows = await this.prisma.user.findMany({
      where: {
        AND: [
          { id: { in: userIds } },
          visible('active'),
          userAccessScope(scope),
        ],
      },
      include: accountInclude,
    });
    if (rows.length !== userIds.length) {
      const found = new Set(rows.map((r) => r.id));
      throw new NotFoundException(
        `Not found in your branches: ${userIds.filter((id) => !found.has(id)).join(', ')}`,
      );
    }
    for (const row of rows) {
      assertCanGrant(actor, rolePermissionNames(row.role));
    }

    const changing = rows.filter((row) => row.roleId !== roleId);
    await this.prisma.$transaction(async (tx) => {
      for (const row of changing) {
        await tx.user.update({ where: { id: row.id }, data: { roleId } });
        await this.audit.record(
          {
            ...entityEntry(row),
            action: AuditAction.UPDATED,
            before: { role: row.role?.name ?? null },
            after: { role: role.name },
          },
          tx,
        );
      }
    });
    if (changing.length > 0) {
      await this.users.invalidateAuthCache(...changing.map((r) => r.id));
    }
    return { updated: changing.length };
  }

  /**
   * Accounts that could be given this role (the
   * picker of POST /roles/:id/members): active accounts in the actor's
   * branches that have another role, never the actor nor the super admin.
   */
  async memberCandidates(
    actor: AuthenticatedUser,
    scope: BranchScope,
    roleId: string,
    query: PaginationDto,
  ): Promise<PaginatedResult<UserAccountDto>> {
    const role = await this.prisma.role.findUnique({
      where: { id: roleId },
      select: { id: true, apiClient: { select: { id: true } } },
    });
    if (!role || role.apiClient) {
      throw new NotFoundException('Role not found.');
    }
    const where: Prisma.UserWhereInput = {
      AND: [
        visible('active'),
        userAccessScope(scope),
        searchFilter(query.search),
        { isActive: true, id: { not: actor.id }, roleId: { not: roleId } },
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.user.findMany({
        where,
        include: accountInclude,
        orderBy: { name: 'asc' },
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.user.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toAccountDto),
      total,
      query.page,
      query.limit,
    );
  }

  /**
   * Removes someone's authenticator app when they lost their phone and
   * recovery codes, and signs them out everywhere; they set it up again at
   * their next sign-in. Not for your own account: turn it off yourself.
   */
  async resetMfa(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
  ): Promise<void> {
    if (id === actor.id) {
      throw new BadRequestException(
        'Turn off your own two-step sign-in with POST /auth/mfa/totp/disable.',
      );
    }
    const account = await this.loadManageable(actor, scope, id);
    await this.mfa.resetFor(account);
  }

  /** An account the request can see (never the super admin); 404 otherwise. */
  private async load(
    scope: BranchScope,
    id: string,
    state: AccountState = 'active',
  ): Promise<AccountRow> {
    const row = await this.prisma.user.findFirst({
      where: { AND: [{ id }, visible(state), userAccessScope(scope)] },
      include: accountInclude,
    });
    if (!row) {
      throw new NotFoundException('Account not found.');
    }
    return row;
  }

  /** Like `load`, and the actor must hold every permission the account has. */
  private async loadManageable(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    state: AccountState = 'active',
  ): Promise<AccountRow> {
    const row = await this.load(scope, id, state);
    assertCanGrant(actor, rolePermissionNames(row.role));
    return row;
  }

  /**
   * An UPDATED entry: on the employee's history for an employee account
   * (only title and kind change here), on the account otherwise.
   */
  private recordAccountChange(
    before: AccountRow,
    after: AccountRow,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const snapshot = before.employee
      ? (row: AccountRow): AuditSnapshot => ({
          title: row.title,
          kind: KIND_LABELS[row.kind],
        })
      : snapshotAccount;
    return this.audit.record(
      {
        ...entityEntry(after),
        action: AuditAction.UPDATED,
        before: snapshot(before),
        after: snapshot(after),
      },
      tx,
    );
  }
}

/** People's accounts (not the super admin, not API clients), by deleted state. */
function visible(state: AccountState): Prisma.UserWhereInput {
  return {
    isSuperAdmin: null,
    kind: { not: UserKind.API_CLIENT },
    deletedAt: state === 'deleted' ? { not: null } : null,
  };
}

function searchFilter(raw?: string): Prisma.UserWhereInput {
  const search = raw?.trim();
  if (!search) return {};
  return {
    OR: [
      { name: { contains: search, mode: 'insensitive' } },
      { email: { contains: search, mode: 'insensitive' } },
      { phone: { contains: search } },
    ],
  };
}

function sentFields(dto: UpdateUserAccountDto): string[] {
  return Object.entries(dto)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field);
}

function assertNotEmployee(
  account: AccountRow,
  action: string,
  route: string,
): void {
  if (account.employee) {
    throw new BadRequestException(
      `This account is an employee. ${action} it with ${route}.`,
    );
  }
}

/** Where an account's audit entries go: the employee's history, or the account's. */
function entityOf(row: AccountRow) {
  return row.employee
    ? {
        entityType: AuditEntity.Employee,
        label: `${formatEmployeeCode(row.employee.employeeNo)} ${row.name}`,
      }
    : { entityType: AuditEntity.User, label: row.email };
}

function entityEntry(row: AccountRow) {
  const { entityType, label } = entityOf(row);
  return { entityType, entityId: row.id, entityLabel: label };
}

function toAccountDto(row: AccountRow): UserAccountDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    title: row.title,
    kind: row.kind,
    // Every account but the super admin (never listed) has a role.
    role: { id: row.role!.id, name: row.role!.name },
    branches: row.branches.map((ub) => ub.branch),
    isActive: row.isActive,
    employeeCode: row.employee
      ? formatEmployeeCode(row.employee.employeeNo)
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/** The fields an account's history tracks, as people read them. */
function snapshotAccount(row: AccountRow): AuditSnapshot {
  return {
    name: row.name,
    email: row.email,
    phone: row.phone,
    title: row.title,
    kind: KIND_LABELS[row.kind],
    role: row.role?.name ?? null,
    accountStatus: row.isActive ? 'Active' : 'Inactive',
    branches:
      row.branches
        .map((ub) => ub.branch.code)
        .sort()
        .join(', ') || null,
  };
}
