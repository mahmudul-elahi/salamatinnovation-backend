import { Injectable } from '@nestjs/common';
import { ApiClientEnvironment, Prisma } from '@prisma/client';
import { hasPermission } from '../../common/authorization/can-grant.js';
import { PERMISSIONS } from '../../common/constants/permissions.constants.js';
import { PrismaService } from '../../database/prisma.service.js';
import { RedisService } from '../../infrastructure/redis/redis.service.js';
import { RealtimeService } from '../../infrastructure/realtime/realtime.service.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';

export const branchSummarySelect = {
  id: true,
  code: true,
  name: true,
} satisfies Prisma.BranchSelect;

/** Loads the active branches a user is assigned to, ordered by code. */
export const activeBranchesInclude = {
  where: { branch: { isActive: true } },
  select: { branch: { select: branchSummarySelect } },
  orderBy: { branch: { code: 'asc' } },
} satisfies Prisma.User$branchesArgs;

/**
 * Prisma include that loads a user's role with its permissions, and the
 * user's active branches.
 */
export const userWithPermissionsInclude = {
  role: {
    include: {
      permissions: {
        include: { permission: true },
        orderBy: { permission: { name: 'asc' } },
      },
    },
  },
  branches: activeBranchesInclude,
  apiClient: { select: { environment: true } },
} satisfies Prisma.UserInclude;

export type UserWithPermissions = Prisma.UserGetPayload<{
  include: typeof userWithPermissionsInclude;
}>;

/** The signed-in user as login and /auth/me show it to the client. */
export interface PresentedUser extends Omit<
  AuthenticatedUser,
  'isSuperAdmin' | 'role'
> {
  /**
   * Always an object, so clients can show `role.name` for everyone. No id:
   * clients decide by `permissions`, never by which role someone has (the
   * employee endpoints carry role ids where a form needs them).
   */
  role: { name: string; isSuperAdmin: boolean };
}

/** How the super admin's role reads in responses. */
export const SUPER_ADMIN_ROLE_NAME = 'Super Admin';

/** What the JWT strategy needs per request; cached briefly in Redis. */
export interface AuthUserRecord extends AuthenticatedUser {
  tokenVersion: number;
  isActive: boolean;
}

const AUTH_USER_CACHE_TTL_MS = 60_000;
const authUserCacheKey = (userId: string) => `auth_user:${userId}`;

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly realtime: RealtimeService,
  ) {}

  static normalizeEmail(email: string): string {
    return email.trim().toLowerCase();
  }

  static toAuthenticatedUser(user: UserWithPermissions): AuthenticatedUser {
    return {
      id: user.id,
      email: user.email,
      name: user.name,
      phone: user.phone,
      isSuperAdmin: user.isSuperAdmin === true,
      role: user.role ? { id: user.role.id, name: user.role.name } : null,
      permissions: user.isSuperAdmin
        ? PERMISSIONS.map((p) => p.name)
        : (user.role?.permissions.map((rp) => rp.permission.name) ?? []),
      branches: user.branches.map((ub) => ub.branch),
      ...(user.apiClient?.environment === ApiClientEnvironment.SANDBOX && {
        readOnly: true as const,
      }),
    };
  }

  /**
   * The user as the client should see them: `branches` lists every branch
   * they can work in, which for users with access to all branches is every
   * active branch (their own assignments are empty). Built per response,
   * not cached, so a new branch shows up at once.
   */
  async presentUser(user: AuthenticatedUser): Promise<PresentedUser> {
    const { isSuperAdmin, role, ...rest } = user;
    const presentedRole = isSuperAdmin
      ? { name: SUPER_ADMIN_ROLE_NAME, isSuperAdmin: true }
      : { name: role?.name ?? '', isSuperAdmin: false };

    // Users who work everywhere get every active branch; whether that is the
    // case is in their permissions (branches:access_all), so no extra flag.
    const branches = hasPermission(user, 'branches:access_all')
      ? await this.prisma.branch.findMany({
          where: { isActive: true },
          select: branchSummarySelect,
          orderBy: { code: 'asc' },
        })
      : user.branches;
    return { ...rest, role: presentedRole, branches };
  }

  /** Returns the user only if it exists, is active and is not soft-deleted. */
  static isUsable<T extends { isActive: boolean; deletedAt: Date | null }>(
    user: T | null | undefined,
  ): user is T {
    return !!user && user.isActive && !user.deletedAt;
  }

  findById(id: string) {
    return this.prisma.user.findUnique({ where: { id } });
  }

  findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: UsersService.normalizeEmail(email) },
    });
  }

  findWithPermissionsById(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      include: userWithPermissionsInclude,
    });
  }

  findWithPermissionsByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email: UsersService.normalizeEmail(email) },
      include: userWithPermissionsInclude,
    });
  }

  /**
   * Loads the authenticated-user view used on every request, served from a
   * short-lived Redis cache. Returns null for missing/inactive/deleted users.
   */
  async getAuthUser(userId: string): Promise<AuthUserRecord | null> {
    const cached = await this.redis.getJson<AuthUserRecord>(
      authUserCacheKey(userId),
    );
    if (cached) {
      return cached;
    }

    const user = await this.findWithPermissionsById(userId);
    if (!UsersService.isUsable(user)) {
      return null;
    }

    const record: AuthUserRecord = {
      ...UsersService.toAuthenticatedUser(user),
      tokenVersion: user.tokenVersion,
      isActive: user.isActive,
    };
    await this.redis.setJson(
      authUserCacheKey(userId),
      record,
      AUTH_USER_CACHE_TTL_MS,
    );
    return record;
  }

  /**
   * Call after any change to a user's status, role, permissions or branches.
   * Their open sockets are closed, so they reconnect with their current
   * rights (branch rooms, or none if they were deactivated).
   */
  async invalidateAuthCache(...userIds: string[]): Promise<void> {
    await this.redis.del(...userIds.map(authUserCacheKey));
    this.realtime.disconnectUsers(userIds);
  }

  /**
   * Updates the password hash and bumps `tokenVersion`, which revokes every
   * access and refresh token issued before this call.
   */
  async updatePassword(userId: string, passwordHash: string) {
    const user = await this.prisma.user.update({
      where: { id: userId },
      data: { password: passwordHash, tokenVersion: { increment: 1 } },
      include: userWithPermissionsInclude,
    });
    await this.invalidateAuthCache(userId);
    return user;
  }

  /** Revokes every token issued to the user ("log out everywhere"). */
  async revokeAllTokens(userId: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { tokenVersion: { increment: 1 } },
    });
    await this.invalidateAuthCache(userId);
  }
}
