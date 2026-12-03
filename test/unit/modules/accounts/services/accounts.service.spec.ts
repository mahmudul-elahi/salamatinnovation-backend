import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction } from '@prisma/client';
import type { AuthenticatedUser } from '../../../../../src/common/types/authenticated-user.js';
import { AccountRulesService } from '../../../../../src/modules/accounts/services/account-rules.service.js';
import { AccountsService } from '../../../../../src/modules/accounts/services/accounts.service.js';
import { BranchScope } from '../../../../../src/modules/branches/branch-scope.js';
import { emailTemplates } from '../../../../helpers/email-templates.js';

const GUL = '11111111-1111-4111-8111-111111111111';

const actor = (
  permissions: string[],
  isSuperAdmin = false,
  id = 'actor',
): AuthenticatedUser => ({
  id,
  email: 'actor@example.com',
  name: 'Actor',
  isSuperAdmin,
  role: isSuperAdmin ? null : { id: 'r', name: 'R' },
  permissions,
  branches: [],
});
const SUPER = actor([], true);
const ALL = new BranchScope(null, 'all');

/** An account as the service loads it. */
const account = (
  overrides: Record<string, unknown> = {},
  rolePermissions: string[] = [],
) => ({
  id: 'acc-1',
  email: 'director@example.com',
  name: 'Director',
  phone: null,
  title: null,
  kind: 'DIRECTOR',
  isActive: true,
  roleId: 'role-acc',
  role: {
    id: 'role-acc',
    name: 'Accountant',
    permissions: rolePermissions.map((name) => ({ permission: { name } })),
  },
  branches: [{ branch: { id: GUL, code: 'GUL-01', name: 'Gulshan' } }],
  employee: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...overrides,
});

describe('AccountsService', () => {
  let prisma: any;
  let audit: { record: ReturnType<typeof vi.fn> };
  let users: Record<string, ReturnType<typeof vi.fn>>;
  let sessions: { revokeAll: ReturnType<typeof vi.fn> };
  let mfa: { resetFor: ReturnType<typeof vi.fn> };
  let service: AccountsService;

  beforeEach(() => {
    prisma = {
      user: {
        findFirst: vi.fn().mockResolvedValue(account()),
        findMany: vi.fn().mockResolvedValue([account()]),
        findUniqueOrThrow: vi.fn().mockResolvedValue(account()),
        update: vi.fn(),
        create: vi.fn().mockResolvedValue(account()),
      },
      role: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'role-cashier',
          name: 'Cashier',
          permissions: [],
        }),
      },
      branch: { count: vi.fn(async ({ where }) => where.id.in.length) },
      userBranch: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      employee: { count: vi.fn().mockResolvedValue(0) },
      $transaction: vi.fn(async (fn) => fn(prisma)),
    };
    audit = { record: vi.fn() };
    users = {
      findByEmail: vi.fn().mockResolvedValue(null),
      invalidateAuthCache: vi.fn(),
    };
    sessions = { revokeAll: vi.fn() };
    mfa = { resetFor: vi.fn() };
    const rules = new AccountRulesService(
      prisma,
      users as never,
      { createSetupToken: vi.fn().mockResolvedValue('token') } as never,
      { send: vi.fn() } as never,
      audit as never,
      { get: () => 'https://pos.example.com' } as never,
      emailTemplates(),
    );
    service = new AccountsService(
      prisma,
      users as never,
      rules,
      sessions as never,
      audit as never,
      mfa as never,
    );
  });

  describe('update', () => {
    it('changes only title and kind on an employee account', async () => {
      prisma.user.findFirst.mockResolvedValue(
        account({ employee: { employeeNo: 4 } }),
      );
      await expect(
        service.update(SUPER, ALL, 'acc-1', { name: 'X', title: 'CFO' }),
      ).rejects.toThrow(/change name with PATCH \/employees\/acc-1/);

      prisma.user.findUniqueOrThrow.mockResolvedValue(
        account({ employee: { employeeNo: 4 }, title: 'CFO' }),
      );
      await service.update(SUPER, ALL, 'acc-1', { title: 'CFO' });
      // On the employee's history, with only the fields /users changes.
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        entityType: 'Employee',
        entityLabel: 'EMP-0004 Director',
        before: { title: null, kind: 'Director' },
        after: { title: 'CFO', kind: 'Director' },
      });
    });

    it('lets people change only their own contact details', async () => {
      prisma.user.findFirst.mockResolvedValue(account({ id: 'actor' }));
      await expect(
        service.update(SUPER, ALL, 'actor', { roleId: 'role-cashier' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(
        service.update(SUPER, ALL, 'actor', { isActive: false }),
      ).rejects.toThrow(/your own isActive/);
      await service.update(SUPER, ALL, 'actor', { title: 'Owner' });
      expect(prisma.user.update).toHaveBeenCalled();
    });

    it('refuses to manage an account above the actor', async () => {
      prisma.user.findFirst.mockResolvedValue(account({}, ['salaries:read']));
      await expect(
        service.update(actor(['users:write']), ALL, 'acc-1', { title: 'X' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('signs a deactivated account out everywhere', async () => {
      await service.update(SUPER, ALL, 'acc-1', { isActive: false });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        isActive: false,
        tokenVersion: { increment: 1 },
      });
      expect(sessions.revokeAll).toHaveBeenCalledWith(
        'acc-1',
        'ACCOUNT_DEACTIVATED',
      );
      expect(users.invalidateAuthCache).toHaveBeenCalledWith('acc-1');
    });
  });

  describe('remove', () => {
    it('leaves employee accounts to /employees', async () => {
      prisma.user.findFirst.mockResolvedValue(
        account({ employee: { employeeNo: 4 } }),
      );
      await expect(service.remove(SUPER, ALL, 'acc-1')).rejects.toThrow(
        /DELETE \/employees\/acc-1/,
      );
    });

    it('refuses to delete yourself', async () => {
      await expect(service.remove(SUPER, ALL, 'actor')).rejects.toThrow(
        BadRequestException,
      );
    });

    it('soft-deletes, audits and signs out', async () => {
      await service.remove(SUPER, ALL, 'acc-1');
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        isActive: false,
        deletedAt: expect.any(Date),
      });
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        entityType: 'User',
        action: AuditAction.DELETED,
      });
      expect(sessions.revokeAll).toHaveBeenCalledWith(
        'acc-1',
        'ACCOUNT_DELETED',
      );
    });
  });

  describe('assignRole', () => {
    it('changes only accounts that do not have the role yet', async () => {
      prisma.user.findMany.mockResolvedValue([
        account(),
        account({ id: 'acc-2', roleId: 'role-cashier' }),
      ]);
      const result = await service.assignRole(SUPER, ALL, 'role-cashier', [
        'acc-1',
        'acc-2',
      ]);
      expect(result).toEqual({ updated: 1 });
      expect(prisma.user.update).toHaveBeenCalledTimes(1);
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        entityId: 'acc-1',
        before: { role: 'Accountant' },
        after: { role: 'Cashier' },
      });
      expect(users.invalidateAuthCache).toHaveBeenCalledWith('acc-1');
    });

    it('is 404 when any account is out of reach', async () => {
      await expect(
        service.assignRole(SUPER, ALL, 'role-cashier', ['acc-1', 'acc-9']),
      ).rejects.toThrow(/acc-9/);
      expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('never changes your own role', async () => {
      await expect(
        service.assignRole(SUPER, ALL, 'role-cashier', ['actor']),
      ).rejects.toThrow(ForbiddenException);
    });

    it('refuses a role with permissions the actor lacks', async () => {
      prisma.role.findUnique.mockImplementation(async (args: any) =>
        args.select.id
          ? { id: 'role-hr', name: 'HR' }
          : {
              permissions: [{ permission: { name: 'salaries:write' } }],
            },
      );
      await expect(
        service.assignRole(actor(['users:write']), ALL, 'role-hr', ['acc-1']),
      ).rejects.toThrow(ForbiddenException);
    });

    it('is 404 for an unknown role', async () => {
      prisma.role.findUnique.mockResolvedValue(null);
      await expect(
        service.assignRole(SUPER, ALL, 'nope', ['acc-1']),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
