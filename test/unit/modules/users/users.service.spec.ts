import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '../../../../src/common/constants/permissions.constants.js';
import { FakeRedis } from '../../../helpers/fake-redis.js';
import { makeUser } from '../../../helpers/fixtures.js';
import { UsersService } from '../../../../src/modules/users/users.service.js';
import type { PrismaService } from '../../../../src/database/prisma.service.js';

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
});
