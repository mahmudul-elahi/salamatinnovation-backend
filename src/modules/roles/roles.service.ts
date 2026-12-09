import {
  ConflictException,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import { assertCanGrant } from '../../common/authorization/can-grant.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService, type AuditSnapshot } from '../audit/audit.service.js';
import { UsersService } from '../users/users.service.js';
import type { CreateRoleDto, RoleDto, UpdateRoleDto } from './dto/role.dto.js';
import { syncPermissionCatalog } from './permission-catalog.js';

const roleInclude = {
  permissions: {
    select: { permission: { select: { name: true } } },
    orderBy: { permission: { name: 'asc' } },
  },
  // Deleted employees keep their role for history; they are not counted.
  _count: { select: { users: { where: { deletedAt: null } } } },
} satisfies Prisma.RoleInclude;

type RoleWithPermissions = Prisma.RoleGetPayload<{
  include: typeof roleInclude;
}>;

/**
 * Roles are runtime data: named sets of permissions that the super admin (or
 * anyone with `roles:write`) creates, edits and deletes. Permissions
 * themselves are fixed in code (`PERMISSIONS`).
 */
@Injectable()
export class RolesService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly audit: AuditService,
  ) {}

  /** Keeps the permissions table in step with the catalog in code. */
  async onModuleInit(): Promise<void> {
    await syncPermissionCatalog(this.prisma);
  }

  async list(): Promise<RoleDto[]> {
    const roles = await this.prisma.role.findMany({
      where: { apiClient: null },
      include: roleInclude,
      orderBy: { name: 'asc' },
    });
    return roles.map(toRoleDto);
  }

  async findById(id: string): Promise<RoleDto> {
    return toRoleDto(await this.load(id));
  }

  async create(actor: AuthenticatedUser, dto: CreateRoleDto): Promise<RoleDto> {
    assertCanGrant(actor, dto.permissions);
    const links = await this.links(dto.permissions);
    const role = await this.prisma.$transaction(async (tx) => {
      const created = await tx.role.create({
        data: {
          name: dto.name,
          description: dto.description,
          permissions: { create: links },
        },
        include: roleInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Role,
          entityId: created.id,
          entityLabel: created.name,
          action: AuditAction.CREATED,
          after: roleSnapshot(created),
        },
        tx,
      );
      return created;
    });
    return toRoleDto(role);
  }

  /**
   * Updates a role. Users who have it get the new permissions on their next
   * request (their cached profile is dropped).
   */
  async update(
    actor: AuthenticatedUser,
    id: string,
    dto: UpdateRoleDto,
  ): Promise<RoleDto> {
    const current = await this.load(id);
    // Only roles entirely within the actor's own permissions can be changed,
    // and only to permissions the actor holds.
    assertCanGrant(actor, permissionNames(current));
    if (dto.permissions) {
      assertCanGrant(actor, dto.permissions);
    }

    const permissions = dto.permissions && (await this.links(dto.permissions));
    const role = await this.prisma.$transaction(async (tx) => {
      if (permissions) {
        await tx.rolePermission.deleteMany({ where: { roleId: id } });
      }
      const updated = await tx.role.update({
        where: { id },
        data: {
          name: dto.name,
          description: dto.description,
          ...(permissions && { permissions: { create: permissions } }),
        },
        include: roleInclude,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Role,
          entityId: id,
          entityLabel: updated.name,
          action: AuditAction.UPDATED,
          before: roleSnapshot(current),
          after: roleSnapshot(updated),
        },
        tx,
      );
      return updated;
    });

    await this.invalidateHolders(id);
    return toRoleDto(role);
  }

  /** Deletes a role nobody has. Reassign its users first. */
  async remove(actor: AuthenticatedUser, id: string): Promise<void> {
    const current = await this.load(id);
    assertCanGrant(actor, permissionNames(current));
    const holders = await this.prisma.user.count({ where: { roleId: id } });
    if (holders > 0) {
      throw new ConflictException(
        `This role is held by ${holders} employee(s), including deleted ones. Give them another role first.`,
      );
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.role.delete({ where: { id } });
      await this.audit.record(
        {
          entityType: AuditEntity.Role,
          entityId: id,
          entityLabel: current.name,
          action: AuditAction.DELETED,
          before: roleSnapshot(current),
        },
        tx,
      );
    });
  }

  private async load(id: string): Promise<RoleWithPermissions> {
    // An API client's role is managed with the client, not here.
    const role = await this.prisma.role.findUnique({
      where: { id },
      include: { ...roleInclude, apiClient: { select: { id: true } } },
    });
    if (!role || role.apiClient) {
      throw new NotFoundException('Role not found.');
    }
    return role;
  }

  /** `rolePermission` create data for permission names (all in the catalog). */
  private async links(names: readonly string[]) {
    const permissions = await this.prisma.permission.findMany({
      where: { name: { in: [...names] } },
      select: { id: true },
    });
    return permissions.map((p) => ({ permissionId: p.id }));
  }

  private async invalidateHolders(roleId: string): Promise<void> {
    const holders = await this.prisma.user.findMany({
      where: { roleId },
      select: { id: true },
    });
    await this.users.invalidateAuthCache(...holders.map((u) => u.id));
  }
}

function roleSnapshot(role: RoleWithPermissions): AuditSnapshot {
  return {
    name: role.name,
    description: role.description,
    permissions: permissionNames(role),
  };
}

function permissionNames(role: RoleWithPermissions): string[] {
  return role.permissions.map((rp) => rp.permission.name);
}

function toRoleDto(role: RoleWithPermissions): RoleDto {
  return {
    id: role.id,
    name: role.name,
    description: role.description,
    permissions: permissionNames(role),
    userCount: role._count.users,
    createdAt: role.createdAt,
    updatedAt: role.updatedAt,
  };
}
