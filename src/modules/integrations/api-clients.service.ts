import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { hash } from '@node-rs/bcrypt';
import {
  AuditAction,
  LoginMethod,
  Prisma,
  SessionEndReason,
  UserKind,
} from '@prisma/client';
import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { assertCanGrant } from '../../common/authorization/can-grant.js';
import type { ClientInfo } from '../../common/decorators/client-info.decorator.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AccountRulesService } from '../accounts/services/account-rules.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { SessionService } from '../auth/services/session.service.js';
import type { AccessTokenPayload } from '../auth/services/token.service.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { UsersService } from '../users/users.service.js';
import type {
  ApiClientDto,
  ApiClientWithSecretDto,
  ClientTokenDto,
  ClientTokenRequestDto,
  CreateApiClientDto,
  UpdateApiClientDto,
} from './integrations.dto.js';

/** A client's session lives this long past its last token. */
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;

const CLIENT = {
  createdBy: { select: { id: true, name: true } },
  role: {
    select: {
      permissions: {
        select: { permission: { select: { name: true } } },
        orderBy: { permission: { name: 'asc' } },
      },
    },
  },
  user: {
    select: {
      branches: {
        select: { branch: { select: { id: true, code: true, name: true } } },
        orderBy: { branch: { name: 'asc' } },
      },
    },
  },
} as const satisfies Prisma.ApiClientInclude;
type ClientRow = Prisma.ApiClientGetPayload<{ include: typeof CLIENT }>;

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

/**
 * Keys for outside systems. Each key is a service account (kind
 * API_CLIENT, cannot sign in) with a role of its own, so every endpoint's
 * permission and branch checks apply to it unchanged. A key never gets a
 * permission or branch its maker does not have.
 */
@Injectable()
export class ApiClientsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly rules: AccountRulesService,
    private readonly users: UsersService,
    private readonly sessions: SessionService,
    private readonly jwt: JwtService,
  ) {}

  async list(): Promise<ApiClientDto[]> {
    const rows = await this.prisma.apiClient.findMany({
      include: CLIENT,
      orderBy: [
        { revokedAt: { sort: 'desc', nulls: 'first' } },
        { name: 'asc' },
      ],
    });
    return rows.map(clientDto);
  }

  async get(id: string): Promise<ApiClientDto> {
    return clientDto(await this.load(id));
  }

  async create(
    actor: AuthenticatedUser,
    scope: BranchScope,
    dto: CreateApiClientDto,
  ): Promise<ApiClientWithSecretDto> {
    assertCanGrant(actor, dto.permissions);
    const branchIds = dto.branchIds ?? [];
    await this.rules.assertBranchesAssignable(scope, branchIds);

    const clientId = `ck_${randomBytes(12).toString('hex')}`;
    const clientSecret = `sk_${randomBytes(32).toString('base64url')}`;
    // Never used: the account cannot sign in with a password.
    const password = await hash(randomBytes(32).toString('base64url'));

    const row = await this.prisma.$transaction(async (tx) => {
      const role = await tx.role.create({
        data: {
          name: `API client: ${dto.name} (${clientId})`,
          description: 'The permissions of an API client',
          permissions: {
            create: dto.permissions.map((name) => ({
              permission: { connect: { name } },
            })),
          },
        },
      });
      const user = await tx.user.create({
        data: {
          email: `${clientId}@api-clients.invalid`,
          password,
          name: dto.name,
          kind: UserKind.API_CLIENT,
          roleId: role.id,
          branches: { create: branchIds.map((branchId) => ({ branchId })) },
        },
      });
      const created = await tx.apiClient.create({
        data: {
          name: dto.name,
          environment: dto.environment,
          clientId,
          secretHash: sha256(clientSecret),
          userId: user.id,
          roleId: role.id,
          createdById: actor.id,
        },
        include: CLIENT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.ApiClient,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: snapshot(created),
        },
        tx,
      );
      return created;
    });
    return { ...clientDto(row), clientSecret };
  }

  async update(
    actor: AuthenticatedUser,
    scope: BranchScope,
    id: string,
    dto: UpdateApiClientDto,
  ): Promise<ApiClientDto> {
    const before = await this.loadActive(id);
    // No changing a key that can do more than you can.
    assertCanGrant(actor, permissionsOf(before));
    if (dto.permissions) assertCanGrant(actor, dto.permissions);
    let branchIds: string[] | null = null;
    if (dto.branchIds) {
      await this.rules.assertBranchesAssignable(scope, dto.branchIds);
      branchIds = await this.rules.mergeOutOfScopeBranches(
        scope,
        before.userId,
        dto.branchIds,
      );
    }

    const row = await this.prisma.$transaction(async (tx) => {
      if (dto.permissions) {
        await tx.rolePermission.deleteMany({
          where: { roleId: before.roleId },
        });
        await tx.rolePermission.createMany({
          data: (
            await tx.permission.findMany({
              where: { name: { in: dto.permissions } },
              select: { id: true },
            })
          ).map((p) => ({ roleId: before.roleId, permissionId: p.id })),
        });
      }
      if (branchIds) {
        await tx.userBranch.deleteMany({ where: { userId: before.userId } });
        await tx.userBranch.createMany({
          data: branchIds.map((branchId) => ({
            userId: before.userId,
            branchId,
          })),
        });
      }
      if (dto.name) {
        await tx.user.update({
          where: { id: before.userId },
          data: { name: dto.name },
        });
      }
      const updated = await tx.apiClient.update({
        where: { id },
        data: { name: dto.name },
        include: CLIENT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.ApiClient,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: snapshot(before),
          after: snapshot(updated),
        },
        tx,
      );
      return updated;
    });
    // Permissions and branches are cached with the account.
    await this.users.invalidateAuthCache(before.userId);
    return clientDto(row);
  }

  /** A new secret; the old one and every token made with it stop working. */
  async rotate(
    actor: AuthenticatedUser,
    id: string,
  ): Promise<ApiClientWithSecretDto> {
    const before = await this.loadActive(id);
    assertCanGrant(actor, permissionsOf(before));
    const clientSecret = `sk_${randomBytes(32).toString('base64url')}`;
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: before.userId },
        data: { tokenVersion: { increment: 1 } },
      });
      const updated = await tx.apiClient.update({
        where: { id },
        data: { secretHash: sha256(clientSecret) },
        include: CLIENT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.ApiClient,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: { secret: 'old' },
          after: { secret: 'new' },
        },
        tx,
      );
      return updated;
    });
    await this.users.invalidateAuthCache(before.userId);
    return { ...clientDto(row), clientSecret };
  }

  /** Ends the key for good; its tokens stop working at once. */
  async revoke(id: string): Promise<ApiClientDto> {
    const before = await this.loadActive(id);
    const row = await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: before.userId },
        data: { isActive: false, tokenVersion: { increment: 1 } },
      });
      const updated = await tx.apiClient.update({
        where: { id },
        data: { revokedAt: new Date() },
        include: CLIENT,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.ApiClient,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: { status: 'ACTIVE' },
          after: { status: 'REVOKED' },
        },
        tx,
      );
      return updated;
    });
    await this.sessions.revokeAll(
      before.userId,
      SessionEndReason.ACCOUNT_DEACTIVATED,
    );
    await this.users.invalidateAuthCache(before.userId);
    return clientDto(row);
  }

  /**
   * The client-credentials exchange: a key for a short-lived access token,
   * used like a person's. The same answer for every wrong key.
   */
  async token(
    dto: ClientTokenRequestDto,
    client: ClientInfo,
  ): Promise<ClientTokenDto> {
    const row = await this.prisma.apiClient.findUnique({
      where: { clientId: dto.clientId },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            tokenVersion: true,
            isActive: true,
            deletedAt: true,
          },
        },
      },
    });
    const given = Buffer.from(sha256(dto.clientSecret));
    const stored = Buffer.from(row?.secretHash ?? sha256(randomUUID()));
    const secretOk =
      given.length === stored.length && timingSafeEqual(given, stored);
    if (
      !row ||
      !secretOk ||
      row.revokedAt ||
      !row.user.isActive ||
      row.user.deletedAt
    ) {
      throw new UnauthorizedException('Invalid client credentials.');
    }

    // One session per client, opened again once it has ended (idle
    // timeout, "sign out everyone").
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    let sessionId = row.sessionId;
    if (sessionId && (await this.sessions.isActive(sessionId, row.userId))) {
      await this.sessions.extend(sessionId, expiresAt);
    } else {
      sessionId = randomUUID();
      await this.sessions.create({
        id: sessionId,
        userId: row.userId,
        loginMethod: LoginMethod.CLIENT_CREDENTIALS,
        client,
        expiresAt,
      });
    }
    await this.prisma.apiClient.update({
      where: { id: row.id },
      data: { sessionId, lastUsedAt: new Date() },
    });

    const payload: AccessTokenPayload = {
      sub: row.userId,
      email: row.user.email,
      tv: row.user.tokenVersion,
      sid: sessionId,
      // A key is not a password: nothing more to ask for.
      mfa: true,
      type: 'access',
    };
    const accessToken = await this.jwt.signAsync(payload);
    const { exp } = this.jwt.decode<{ exp: number }>(accessToken);
    return {
      accessToken,
      tokenType: 'Bearer',
      expiresIn: Math.max(0, exp - Math.floor(Date.now() / 1000)),
    };
  }

  private async load(id: string): Promise<ClientRow> {
    const row = await this.prisma.apiClient.findUnique({
      where: { id },
      include: CLIENT,
    });
    if (!row) throw new NotFoundException('API client not found.');
    return row;
  }

  private async loadActive(id: string): Promise<ClientRow> {
    const row = await this.load(id);
    if (row.revokedAt) {
      throw new ForbiddenException('This API client is revoked.');
    }
    return row;
  }
}

const permissionsOf = (row: ClientRow) =>
  row.role.permissions.map((p) => p.permission.name);

function snapshot(row: ClientRow) {
  return {
    name: row.name,
    clientId: row.clientId,
    environment: row.environment,
    permissions: permissionsOf(row).join(', '),
    branches: row.user.branches.map((b) => b.branch.code).join(', '),
  };
}

function clientDto(row: ClientRow): ApiClientDto {
  return {
    id: row.id,
    name: row.name,
    clientId: row.clientId,
    environment: row.environment,
    permissions: permissionsOf(row),
    branches: row.user.branches.map((b) => b.branch),
    status: row.revokedAt ? 'REVOKED' : 'ACTIVE',
    lastUsedAt: row.lastUsedAt,
    revokedAt: row.revokedAt,
    createdBy: row.createdBy,
    createdAt: row.createdAt,
  };
}
