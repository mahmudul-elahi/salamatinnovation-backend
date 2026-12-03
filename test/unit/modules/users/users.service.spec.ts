import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '../../../../src/common/constants/permissions.constants.js';
import { FakeRedis } from '../../../helpers/fake-redis.js';
import { makeUser } from '../../../helpers/fixtures.js';
import { UsersService } from '../../../../src/modules/users/users.service.js';
import type { PrismaService } from '../../../../src/database/prisma.service.js';
import { fakeRealtime } from '../../../helpers/email-templates.js';

describe('UsersService', () => {
  describe('toAuthenticatedUser', () => {
    it('flattens role permissions and branches', () => {
      expect(UsersService.toAuthenticatedUser(makeUser())).toMatchObject({
        name: 'Jane Doe',
        isSuperAdmin: false,
        role: { id: 'role-1', name: 'Store Manager' },
        permissions: ['employees:read'],
        branches: [{ id: 'branch-1', code: 'GUL-01', name: 'Gulshan Branch' }],
      });
    });

    it('gives the super admin no role and every permission', () => {
      const user = UsersService.toAuthenticatedUser(
        makeUser({ isSuperAdmin: true, roleId: null, role: null }),
      );
      expect(user.isSuperAdmin).toBe(true);
      expect(user.role).toBeNull();
      expect(user.permissions).toEqual(PERMISSIONS.map((p) => p.name));
    });
  });

  describe('getAuthUser', () => {
    let redis: FakeRedis;
    let findUnique: ReturnType<typeof vi.fn>;
    let service: UsersService;

    beforeEach(() => {
      redis = new FakeRedis();
      findUnique = vi.fn().mockResolvedValue(makeUser());
      service = new UsersService(
        { user: { findUnique } } as unknown as PrismaService,
        redis.asService(),
        fakeRealtime() as never,
      );
    });

    it('loads once, then serves from the cache until invalidated', async () => {
      expect((await service.getAuthUser('user-1'))?.email).toBe(
        'jane@example.com',
      );
      await service.getAuthUser('user-1');
      expect(findUnique).toHaveBeenCalledTimes(1);

      await service.invalidateAuthCache('user-1');
      await service.getAuthUser('user-1');
      expect(findUnique).toHaveBeenCalledTimes(2);
    });

    it('returns null for deleted or deactivated accounts', async () => {
      findUnique.mockResolvedValue(makeUser({ deletedAt: new Date() }));
      expect(await service.getAuthUser('user-1')).toBeNull();
      findUnique.mockResolvedValue(makeUser({ isActive: false }));
      expect(await service.getAuthUser('user-1')).toBeNull();
    });
  });

  describe('presentUser', () => {
    const allActive = [
      { id: 'b1', code: 'CTG-01', name: 'Chattogram' },
      { id: 'b2', code: 'GUL-01', name: 'Gulshan' },
    ];
    let findMany: ReturnType<typeof vi.fn>;
    let service: UsersService;

    beforeEach(() => {
      findMany = vi.fn().mockResolvedValue(allActive);
      service = new UsersService(
        { branch: { findMany } } as unknown as PrismaService,
        new FakeRedis().asService(),
        fakeRealtime() as never,
      );
    });

    it('keeps assigned branches for branch-bound users', async () => {
      const user = UsersService.toAuthenticatedUser(makeUser());
      const presented = await service.presentUser(user);
      expect(presented).toMatchObject({
        branches: user.branches,
        role: { name: 'Store Manager', isSuperAdmin: false },
      });
      expect(presented).not.toHaveProperty('isSuperAdmin');
      expect(findMany).not.toHaveBeenCalled();
    });

    it('lists every active branch for the super admin', async () => {
      const presented = await service.presentUser(
        UsersService.toAuthenticatedUser(
          makeUser({
            isSuperAdmin: true,
            roleId: null,
            role: null,
            branches: [],
          }),
        ),
      );
      expect(presented).toMatchObject({
        branches: allActive,
        role: { name: 'Super Admin', isSuperAdmin: true },
      });
      expect(findMany.mock.calls[0][0].where).toEqual({ isActive: true });
    });

    it('lists every active branch for branches:access_all', async () => {
      const user = {
        ...UsersService.toAuthenticatedUser(makeUser()),
        permissions: ['branches:access_all'],
      };
      expect((await service.presentUser(user)).branches).toEqual(allActive);
    });
  });
});
