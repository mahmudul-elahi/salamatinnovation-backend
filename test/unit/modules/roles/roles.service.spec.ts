import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { RolesService } from '../../../../src/modules/roles/roles.service.js';
import type { PrismaService } from '../../../../src/database/prisma.service.js';
import type { UsersService } from '../../../../src/modules/users/users.service.js';
import type { AuthenticatedUser } from '../../../../src/common/types/authenticated-user.js';

const now = new Date('2026-01-01T00:00:00Z');

const roleRow = (permissions: string[], users = 0) => ({
  id: 'role-1',
  name: 'Supervisor',
  description: null,
  createdAt: now,
  updatedAt: now,
  permissions: permissions.map((name) => ({ permission: { name } })),
  _count: { users },
});

const actor = (
  permissions: string[],
  isSuperAdmin = false,
): AuthenticatedUser => ({
  id: 'actor',
  email: 'actor@example.com',
  name: 'A A',
  isSuperAdmin,
  role: isSuperAdmin ? null : { id: 'r', name: 'R' },
  permissions,
  branches: [],
});

const SUPER = actor([], true);
const DELEGATE = actor(['roles:write', 'employees:read', 'branches:read']);

describe('RolesService', () => {
  let prisma: {
    role: Record<string, ReturnType<typeof vi.fn>>;
    permission: Record<string, ReturnType<typeof vi.fn>>;
    rolePermission: Record<string, ReturnType<typeof vi.fn>>;
    user: Record<string, ReturnType<typeof vi.fn>>;
    $transaction: ReturnType<typeof vi.fn>;
  };
  let users: { invalidateAuthCache: ReturnType<typeof vi.fn> };
  let audit: { record: ReturnType<typeof vi.fn> };
  let service: RolesService;

  beforeEach(() => {
    prisma = {
      role: {
        findUnique: vi.fn().mockResolvedValue(roleRow(['employees:read'])),
        create: vi.fn(async ({ data }) =>
          roleRow(data.permissions.create.map(() => 'x')),
        ),
        update: vi.fn().mockResolvedValue(roleRow(['branches:read'])),
        delete: vi.fn().mockResolvedValue(undefined),
      },
      permission: {
        findMany: vi.fn(async ({ where }) =>
          where.name.in.map((name: string) => ({ id: `perm-${name}` })),
        ),
      },
      rolePermission: { deleteMany: vi.fn() },
      user: {
        findMany: vi.fn().mockResolvedValue([{ id: 'u1' }, { id: 'u2' }]),
        count: vi.fn().mockResolvedValue(0),
      },
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    users = { invalidateAuthCache: vi.fn() };
    audit = { record: vi.fn() };
    service = new RolesService(
      prisma as unknown as PrismaService,
      users as unknown as UsersService,
      audit as never,
    );
  });

  describe('create', () => {
    it('links the requested permissions', async () => {
      await service.create(SUPER, {
        name: 'Supervisor',
        permissions: ['employees:read', 'branches:read'],
      });
      expect(prisma.role.create.mock.calls[0][0].data.permissions).toEqual({
        create: [
          { permissionId: 'perm-employees:read' },
          { permissionId: 'perm-branches:read' },
        ],
      });
    });

    it('stops a delegate from granting permissions they lack', async () => {
      await expect(
        service.create(DELEGATE, {
          name: 'Too Strong',
          permissions: ['employees:read', 'employees:write'],
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.role.create).not.toHaveBeenCalled();
    });
  });

  describe('update', () => {
    it('replaces permissions and drops the holders cached profiles', async () => {
      const role = await service.update(SUPER, 'role-1', {
        permissions: ['branches:read'],
      });

      expect(prisma.rolePermission.deleteMany).toHaveBeenCalledWith({
        where: { roleId: 'role-1' },
      });
      expect(users.invalidateAuthCache).toHaveBeenCalledWith('u1', 'u2');
      // Before and after, as permission names, for the audit log.
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        entityType: 'Role',
        action: 'UPDATED',
        before: { permissions: ['employees:read'] },
        after: { permissions: ['branches:read'] },
      });
      expect(role.permissions).toEqual(['branches:read']);
    });

    it('keeps permissions when only the name changes', async () => {
      await service.update(SUPER, 'role-1', { name: 'Renamed' });
      expect(prisma.rolePermission.deleteMany).not.toHaveBeenCalled();
      expect(prisma.role.update.mock.calls[0][0].data).toEqual({
        name: 'Renamed',
        description: undefined,
      });
    });

    it('stops a delegate from changing a role above their level', async () => {
      prisma.role.findUnique.mockResolvedValue(roleRow(['employees:write']));
      await expect(
        service.update(DELEGATE, 'role-1', { name: 'Renamed' }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.role.update).not.toHaveBeenCalled();
    });

    it('is 404 for an unknown role', async () => {
      prisma.role.findUnique.mockResolvedValue(null);
      await expect(
        service.update(SUPER, 'missing', { name: 'X' }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('remove', () => {
    it('refuses to delete a role users still have, deleted ones included', async () => {
      prisma.user.count.mockResolvedValue(3);
      await expect(service.remove(SUPER, 'role-1')).rejects.toBeInstanceOf(
        ConflictException,
      );
      expect(prisma.role.delete).not.toHaveBeenCalled();
    });

    it('deletes an unused role', async () => {
      await service.remove(SUPER, 'role-1');
      expect(prisma.role.delete).toHaveBeenCalledWith({
        where: { id: 'role-1' },
      });
    });
  });
});
