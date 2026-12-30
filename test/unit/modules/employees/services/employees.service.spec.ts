import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { AuditAction, Prisma, SessionEndReason } from '@prisma/client';
import { EmployeesService } from '../../../../../src/modules/employees/services/employees.service.js';
import { AccountRulesService } from '../../../../../src/modules/accounts/services/account-rules.service.js';
import { BranchScope } from '../../../../../src/modules/branches/branch-scope.js';
import type { AuthenticatedUser } from '../../../../../src/common/types/authenticated-user.js';
import type { PrismaService } from '../../../../../src/database/prisma.service.js';
import type { UsersService } from '../../../../../src/modules/users/users.service.js';
import type { PasswordService } from '../../../../../src/modules/auth/services/password.service.js';
import type { SessionService } from '../../../../../src/modules/auth/services/session.service.js';
import type { MailService } from '../../../../../src/infrastructure/mail/mail.service.js';
import type { CreateEmployeeDto } from '../../../../../src/modules/employees/dto/employee.dto.js';
import type { EmployeeRow } from '../../../../../src/modules/employees/employee-row.js';
import { makeEmployeeRow } from '../../../../helpers/employee-fixtures.js';
import { emailTemplates } from '../../../../helpers/email-templates.js';

const GUL = '11111111-1111-4111-8111-111111111111';
const DHN = '22222222-2222-4222-8222-222222222222';
const CTG = '33333333-3333-4333-8333-333333333333';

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
const MANAGER = actor([
  'employees:read',
  'employees:write',
  'employees:delete',
]);
const HR = actor([
  'employees:read',
  'employees:write',
  'salaries:read',
  'salaries:write',
]);

/** A cashier-level employee; `rolePermissions` sets what their role holds. */
const employeeRow = (
  rolePermissions: string[] = [],
  overrides: Partial<EmployeeRow> = {},
) => {
  const row = makeEmployeeRow(overrides);
  row.user.role = {
    id: 'role-cashier',
    name: 'Cashier',
    permissions: rolePermissions.map((name) => ({ permission: { name } })),
  };
  return row;
};

const createDto = (overrides: Partial<CreateEmployeeDto> = {}) =>
  ({
    name: 'Nusrat Jahan',
    email: 'nusrat@example.com',
    gender: 'FEMALE',
    designationId: 'des-1',
    departmentId: 'dep-1',
    statusId: 'status-probation',
    joiningDate: '2026-09-01',
    roleId: 'role-cashier',
    branchIds: [GUL],
    ...overrides,
  }) as CreateEmployeeDto;

describe('EmployeesService', () => {
  let prisma: Record<string, Record<string, ReturnType<typeof vi.fn>>> & {
    $transaction: ReturnType<typeof vi.fn>;
  };
  let users: Record<string, ReturnType<typeof vi.fn>>;
  let passwords: { createSetupToken: ReturnType<typeof vi.fn> };
  let sessions: { revokeAll: ReturnType<typeof vi.fn> };
  let mail: { send: ReturnType<typeof vi.fn> };
  let audit: Record<string, ReturnType<typeof vi.fn>>;
  let files: Record<string, ReturnType<typeof vi.fn>>;
  let jobHistory: Record<string, ReturnType<typeof vi.fn>>;
  let service: EmployeesService;

  beforeEach(() => {
    prisma = {
      employee: {
        findMany: vi.fn().mockResolvedValue([employeeRow()]),
        findFirst: vi.fn().mockResolvedValue(employeeRow()),
        findUniqueOrThrow: vi.fn().mockResolvedValue(employeeRow()),
        count: vi.fn().mockResolvedValue(1),
        update: vi.fn(),
      },
      user: {
        create: vi.fn().mockResolvedValue({
          id: 'emp-1',
          email: 'nusrat@example.com',
          name: 'Nusrat Jahan',
        }),
        update: vi.fn(),
      },
      role: {
        findUnique: vi.fn().mockResolvedValue({ permissions: [] }),
      },
      branch: {
        count: vi.fn(async ({ where }) => where.id.in.length),
      },
      department: { count: vi.fn().mockResolvedValue(1) },
      designation: { count: vi.fn().mockResolvedValue(1) },
      employeeStatus: { count: vi.fn().mockResolvedValue(1) },
      workShift: { count: vi.fn().mockResolvedValue(1) },
      userBranch: {
        findMany: vi.fn().mockResolvedValue([]),
        deleteMany: vi.fn(),
        createMany: vi.fn(),
      },
      // Interactive (callback) and batch (array) transactions.
      $transaction: vi.fn(async (arg) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
      ),
    } as never;
    users = {
      findByEmail: vi.fn().mockResolvedValue(null),
      invalidateAuthCache: vi.fn(),
    };
    passwords = { createSetupToken: vi.fn().mockResolvedValue('setup-token') };
    sessions = { revokeAll: vi.fn() };
    mail = { send: vi.fn() };
    audit = { record: vi.fn(), list: vi.fn() };
    let stored = 0;
    files = {
      storeImage: vi.fn(async () => ({ id: `photo-${++stored}` })),
      remove: vi.fn(async (ids: string[]) => ids.length),
      url: vi.fn(
        async (file: { id: string }, { width }: { width?: number } = {}) =>
          `https://files.test/${file.id}${width ? `-${width}` : ''}`,
      ),
    };
    jobHistory = {
      start: vi.fn(),
      sync: vi.fn(),
      moveJoiningDate: vi.fn(),
    };
    const accounts = new AccountRulesService(
      prisma as unknown as PrismaService,
      users as unknown as UsersService,
      passwords as unknown as PasswordService,
      mail as unknown as MailService,
      audit as never,
      { get: () => 'https://pos.example.com/' } as never,
      emailTemplates(),
    );
    service = new EmployeesService(
      prisma as unknown as PrismaService,
      users as unknown as UsersService,
      accounts,
      sessions as unknown as SessionService,
      audit as never,
      files as never,
      jobHistory as never,
      { set: vi.fn(), moveJoiningDate: vi.fn() } as never,
    );
  });

  describe('create', () => {
    it('creates the account and profile, records it, and emails a link', async () => {
      const employee = await service.create(
        SUPER,
        new BranchScope(null, 'all'),
        createDto({ salary: '22000.00' }),
      );

      const { data } = prisma.user.create.mock.calls[0][0];
      expect(data).toMatchObject({
        email: 'nusrat@example.com',
        roleId: 'role-cashier',
        branches: { create: [{ branchId: GUL }] },
        employee: {
          create: {
            joiningDate: new Date('2026-09-01T00:00:00.000Z'),
            salary: '22000.00',
          },
        },
      });
      // A random bcrypt hash nobody knows, not an empty password.
      expect(data.password).toMatch(/^\$2[aby]\$/);
      // Audited in the same transaction, salary in an entry of its own.
      expect(audit.record.mock.calls[0]).toEqual([
        expect.objectContaining({
          entityType: 'Employee',
          entityId: 'emp-1',
          entityLabel: 'EMP-0007 Nusrat Jahan',
          action: AuditAction.CREATED,
          sensitive: { salary: 'salaries:read' },
        }),
        prisma,
      ]);
      expect(audit.record.mock.calls[1][0].action).toBe(
        AuditAction.INVITE_SENT,
      );

      const [to, rendered, options] = mail.send.mock.calls[0];
      expect(to).toBe('nusrat@example.com');
      expect(rendered.text).toContain(
        'https://pos.example.com/set-password?token=setup-token',
      );
      expect(options).toEqual({ sensitive: true });
      expect(employee).toMatchObject({ id: 'emp-1', code: 'EMP-0007' });
    });

    it('leaves the salary unset when none is given', async () => {
      await service.create(MANAGER, new BranchScope(null, [GUL]), createDto());
      expect(
        prisma.user.create.mock.calls[0][0].data.employee.create.salary,
      ).toBeNull();
    });

    it('needs salaries:write to set a salary', async () => {
      await expect(
        service.create(
          MANAGER,
          new BranchScope(null, [GUL]),
          createDto({ salary: '22000.00' }),
        ),
      ).rejects.toThrow(/salaries:write/);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('does not email a link when the account is created inactive', async () => {
      await service.create(
        SUPER,
        new BranchScope(null, 'all'),
        createDto({ isActive: false }),
      );
      expect(prisma.user.create.mock.calls[0][0].data.isActive).toBe(false);
      expect(mail.send).not.toHaveBeenCalled();
    });

    it('refuses a role with permissions the actor lacks', async () => {
      prisma.role.findUnique.mockResolvedValue({
        permissions: [{ permission: { name: 'roles:write' } }],
      });
      await expect(
        service.create(MANAGER, new BranchScope(null, [GUL]), createDto()),
      ).rejects.toThrow(/cannot grant permissions/);
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('refuses branches outside the actor scope, and no branch for scoped actors', async () => {
      await expect(
        service.create(
          MANAGER,
          new BranchScope(null, [GUL]),
          createDto({ branchIds: [CTG] }),
        ),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(
        service.create(
          MANAGER,
          new BranchScope(null, [GUL]),
          createDto({ branchIds: [] }),
        ),
      ).rejects.toThrow('Assign at least one of your branches.');
    });

    it('refuses unknown lookups', async () => {
      prisma.employeeStatus.count.mockResolvedValue(0);
      await expect(
        service.create(SUPER, new BranchScope(null, 'all'), createDto()),
      ).rejects.toThrow('Employee status not found.');
    });

    it('points a deleted employee email at restore', async () => {
      users.findByEmail.mockResolvedValue({ deletedAt: new Date() });
      await expect(
        service.create(SUPER, new BranchScope(null, 'all'), createDto()),
      ).rejects.toThrow(/Restore them/);

      users.findByEmail.mockResolvedValue({ deletedAt: null });
      await expect(
        service.create(SUPER, new BranchScope(null, 'all'), createDto()),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('reading', () => {
    it('hides salaries without salaries:read', async () => {
      const page = await service.list(MANAGER, new BranchScope(null, [GUL]), {
        page: 1,
        limit: 20,
        skip: 0,
      } as never);
      expect(page.items[0].salary).toBeNull();

      const hr = await service.findById(
        HR,
        new BranchScope(null, 'all'),
        'emp-1',
      );
      expect(hr.salary).toBe('22000.00');
    });

    it('scopes lists to the selected branch, else every accessible branch', async () => {
      const whereFor = async (scope: BranchScope) => {
        await service.list(SUPER, scope, {
          page: 1,
          limit: 20,
          skip: 0,
        } as never);
        return prisma.employee.findMany.mock.calls.at(-1)![0].where.AND[1];
      };
      expect(await whereFor(new BranchScope(DHN, [GUL, DHN]))).toEqual({
        user: { branches: { some: { branchId: DHN } } },
      });
      expect(await whereFor(new BranchScope(null, [GUL, DHN]))).toEqual({
        user: { branches: { some: { branchId: { in: [GUL, DHN] } } } },
      });
      expect(await whereFor(new BranchScope(null, 'all'))).toEqual({});
    });

    it('searches by employee code and lists deleted employees on request', async () => {
      await service.list(SUPER, new BranchScope(null, 'all'), {
        page: 1,
        limit: 20,
        skip: 0,
        search: 'EMP-0042',
        deleted: true,
      } as never);
      const [state, , search] =
        prisma.employee.findMany.mock.calls[0][0].where.AND;
      expect(state).toEqual({ user: { deletedAt: { not: null } } });
      expect(search.OR).toContainEqual({ employeeNo: 42 });
    });

    it('returns your own record with your salary, whatever your permissions', async () => {
      const own = await service.findOwn(actor([]));
      expect(own.salary).toBe('22000.00');

      prisma.employee.findFirst.mockResolvedValue(null);
      await expect(service.findOwn(SUPER)).rejects.toBeInstanceOf(
        NotFoundException,
      );
    });
  });

  describe('update', () => {
    it('audits the record before and after the change', async () => {
      prisma.employee.findUniqueOrThrow.mockResolvedValue(
        employeeRow([], { salary: new Prisma.Decimal('25000') }),
      );
      await service.update(HR, new BranchScope(null, 'all'), 'emp-1', {
        salary: '25000',
      });

      const [entry, db] = audit.record.mock.calls[0];
      expect(db).toBe(prisma);
      expect(entry).toMatchObject({
        action: AuditAction.UPDATED,
        before: { salary: '22000.00', role: 'Cashier' },
        after: { salary: '25000.00', role: 'Cashier' },
        sensitive: { salary: 'salaries:read' },
      });
    });

    it('needs salaries:write to change a salary', async () => {
      await expect(
        service.update(MANAGER, new BranchScope(null, [GUL]), 'emp-1', {
          salary: '1.00',
        }),
      ).rejects.toThrow(/salaries:write/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lets people change only their own contact details', async () => {
      const self = actor(['employees:write', 'salaries:write'], false, 'emp-1');
      await service.update(self, new BranchScope(null, 'all'), 'emp-1', {
        name: 'New Name',
        phone: '+8801711111111',
      });

      await expect(
        service.update(self, new BranchScope(null, 'all'), 'emp-1', {
          salary: '99999',
          statusId: 'status-permanent',
        }),
      ).rejects.toThrow('You cannot change your own salary, statusId.');
    });

    it('keeps branches the actor cannot see', async () => {
      prisma.userBranch.findMany.mockResolvedValue([
        { branchId: GUL },
        { branchId: CTG },
      ]);
      await service.update(
        MANAGER,
        new BranchScope(null, [GUL, DHN]),
        'emp-1',
        {
          branchIds: [DHN],
        },
      );

      const kept = prisma.userBranch.createMany.mock.calls[0][0].data.map(
        (d: { branchId: string }) => d.branchId,
      );
      expect(kept.sort()).toEqual([CTG, DHN].sort());
      expect(users.invalidateAuthCache).toHaveBeenCalledWith('emp-1');
    });

    it('refuses to edit an employee above the actor', async () => {
      prisma.employee.findFirst.mockResolvedValue(employeeRow(['roles:write']));
      await expect(
        service.update(MANAGER, new BranchScope(null, [GUL]), 'emp-1', {
          name: 'X',
        }),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('deactivating revokes tokens and every session', async () => {
      await service.update(MANAGER, new BranchScope(null, [GUL]), 'emp-1', {
        isActive: false,
      });
      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        isActive: false,
        tokenVersion: { increment: 1 },
      });
      expect(sessions.revokeAll).toHaveBeenCalledWith(
        'emp-1',
        SessionEndReason.ACCOUNT_DEACTIVATED,
      );
    });

    it('is 404 for an employee outside the actor branches', async () => {
      prisma.employee.findFirst.mockResolvedValue(null);
      await expect(
        service.update(MANAGER, new BranchScope(null, [DHN]), 'emp-1', {}),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('delete and restore', () => {
    it('deletes: deactivates, records it, revokes every session', async () => {
      await service.remove(MANAGER, new BranchScope(null, [GUL]), 'emp-1');

      expect(prisma.user.update.mock.calls[0][0].data).toMatchObject({
        isActive: false,
        tokenVersion: { increment: 1 },
      });
      expect(audit.record.mock.calls[0][0].action).toBe(AuditAction.DELETED);
      expect(sessions.revokeAll).toHaveBeenCalledWith(
        'emp-1',
        SessionEndReason.ACCOUNT_DELETED,
      );
    });

    it('refuses to delete yourself', async () => {
      await expect(
        service.remove(MANAGER, new BranchScope(null, 'all'), 'actor'),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('restores only deleted employees, as active', async () => {
      await service.restore(MANAGER, new BranchScope(null, [GUL]), 'emp-1');

      const where = prisma.employee.findFirst.mock.calls[0][0].where;
      expect(where.AND[1]).toEqual({ user: { deletedAt: { not: null } } });
      expect(prisma.user.update.mock.calls[0][0].data).toEqual({
        deletedAt: null,
        isActive: true,
      });
      expect(audit.record.mock.calls[0][0].action).toBe(AuditAction.RESTORED);
    });
  });

  describe('history', () => {
    it("reads the employee's audit entries after the scope check", async () => {
      await service.history(
        MANAGER,
        new BranchScope(null, [GUL]),
        'emp-1',
        2,
        10,
      );
      expect(audit.list).toHaveBeenCalledWith(
        MANAGER,
        { entityType: 'Employee', entityId: 'emp-1' },
        2,
        10,
      );

      prisma.employee.findFirst.mockResolvedValue(null);
      await expect(
        service.history(MANAGER, new BranchScope(null, [DHN]), 'emp-1', 1, 20),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('photo', () => {
    const PNG = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      'base64',
    );
    const file = (buffer: Buffer, mimetype = 'image/png') => ({
      buffer,
      mimetype,
      size: buffer.length,
      originalname: 'me.png',
    });
    const photoOf = (id: string) => ({
      id,
      key: `employees/photos/${id}.webp`,
      mimeType: 'image/webp',
      status: 'READY' as const,
      isPublic: false,
      purpose: 'EMPLOYEE_PHOTO' as const,
      originalName: 'photo.webp',
      variants: { 128: `employees/photos/${id}-128.webp` },
    });

    beforeEach(() => {
      // The own-photo path reads the updated row back from the update.
      prisma.employee.update = vi.fn(async ({ data }) =>
        employeeRow([], {
          photoFileId: data.photoFileId ?? null,
          photo: data.photoFileId ? photoOf(data.photoFileId) : null,
        }),
      );
    });

    it('stores a photo sent with a new employee as a private WebP file with a thumbnail', async () => {
      await service.create(
        SUPER,
        new BranchScope(null, 'all'),
        createDto(),
        // Declared as JPEG, but the bytes are a PNG: the bytes win.
        file(PNG, 'image/jpeg'),
      );
      const [[input]] = files.storeImage.mock.calls;
      expect(input).toMatchObject({
        purpose: 'EMPLOYEE_PHOTO',
        uploadedById: SUPER.id,
      });
      // WebP whatever came in: RIFF....WEBP.
      expect(input.buffer.subarray(8, 12).toString()).toBe('WEBP');
      expect(Object.keys(input.variants)).toEqual(['128']);

      const { data } = prisma.user.create.mock.calls[0][0];
      expect(data.employee.create.photoFileId).toBe('photo-1');
    });

    it('creates without a photo when none is sent', async () => {
      await service.create(SUPER, new BranchScope(null, 'all'), createDto());
      expect(files.storeImage).not.toHaveBeenCalled();
      expect(
        prisma.user.create.mock.calls[0][0].data.employee.create.photoFileId,
      ).toBeNull();
    });

    it('replaces the photo on update and deletes the old file afterwards', async () => {
      prisma.employee.findFirst.mockResolvedValue(
        employeeRow([], { photoFileId: 'old', photo: photoOf('old') }),
      );
      await service.update(
        MANAGER,
        new BranchScope(null, [GUL]),
        'emp-1',
        { name: 'Renamed' },
        file(PNG),
      );
      expect(prisma.employee.update.mock.calls[0][0].data.photoFileId).toBe(
        'photo-1',
      );
      expect(files.remove).toHaveBeenCalledWith(['old']);
    });

    it('leaves the photo alone when the update has none', async () => {
      prisma.employee.findFirst.mockResolvedValue(
        employeeRow([], { photoFileId: 'old', photo: photoOf('old') }),
      );
      await service.update(MANAGER, new BranchScope(null, [GUL]), 'emp-1', {
        name: 'Renamed',
      });
      expect(prisma.employee.update.mock.calls[0][0].data).not.toHaveProperty(
        'photoFileId',
      );
      expect(files.remove).not.toHaveBeenCalled();
    });

    it('removes the photo with removePhoto', async () => {
      prisma.employee.findFirst.mockResolvedValue(
        employeeRow([], { photoFileId: 'old', photo: photoOf('old') }),
      );
      await service.update(MANAGER, new BranchScope(null, [GUL]), 'emp-1', {
        removePhoto: true,
      });
      expect(prisma.employee.update.mock.calls[0][0].data).toMatchObject({
        photoFileId: null,
      });
      expect(files.remove).toHaveBeenCalledWith(['old']);
    });

    it('refuses a photo and removePhoto together', async () => {
      await expect(
        service.update(
          MANAGER,
          new BranchScope(null, [GUL]),
          'emp-1',
          { removePhoto: true },
          file(PNG),
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects files that are not JPEG, PNG or WebP before saving anything', async () => {
      await expect(
        service.create(
          SUPER,
          new BranchScope(null, 'all'),
          createDto(),
          file(Buffer.from('<svg onload="alert(1)"/>')),
        ),
      ).rejects.toThrow(/^Photo: /);
      expect(files.storeImage).not.toHaveBeenCalled();
      expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('deletes the stored file again if saving fails', async () => {
      prisma.$transaction.mockRejectedValueOnce(new Error('db down'));
      await expect(
        service.create(
          SUPER,
          new BranchScope(null, 'all'),
          createDto(),
          file(PNG),
        ),
      ).rejects.toThrow('db down');
      expect(files.remove).toHaveBeenCalledWith(['photo-1']);
    });

    it('lets people change their own photo, also through their own record', async () => {
      const self = actor(['employees:write'], false, 'emp-1');
      const dto = await service.setOwnPhoto(self, file(PNG));
      expect(files.storeImage).toHaveBeenCalledTimes(1);
      // Links to the photo and its 128 px copy.
      expect(dto).toMatchObject({
        photoUrl: 'https://files.test/photo-1',
        photoThumbUrl: 'https://files.test/photo-1-128',
      });

      await service.update(self, new BranchScope(null, 'all'), 'emp-1', {
        removePhoto: true,
      });
    });
  });

  describe('job history', () => {
    it('starts it with a new employee, in the same transaction', async () => {
      await service.create(SUPER, new BranchScope(null, 'all'), createDto());
      expect(jobHistory.start).toHaveBeenCalledWith(
        prisma,
        'emp-1',
        expect.objectContaining({ userId: 'emp-1' }),
        SUPER.id,
      );
    });

    it('brings it in line after an edit, moving the start with the joining date', async () => {
      await service.update(HR, new BranchScope(null, 'all'), 'emp-1', {
        departmentId: 'dep-2',
      });
      expect(jobHistory.sync).toHaveBeenCalledWith(
        prisma,
        'emp-1',
        expect.anything(),
        HR.id,
      );
      expect(jobHistory.moveJoiningDate).not.toHaveBeenCalled();

      // The fixture joined on 2026-09-01.
      await service.update(HR, new BranchScope(null, 'all'), 'emp-1', {
        joiningDate: '2026-08-15',
      });
      expect(jobHistory.moveJoiningDate).toHaveBeenCalledWith(
        prisma,
        'emp-1',
        expect.any(Date),
      );
    });

    it('is never changed on your own record', async () => {
      const self = actor(['employees:write', 'salaries:write'], false, 'emp-1');
      await expect(
        service.changeJob(self, new BranchScope(null, 'all'), 'emp-1', {
          type: 'DEPARTMENT',
          refId: 'dep-2',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('needs salaries:write for a salary change', async () => {
      await expect(
        service.changeJob(MANAGER, new BranchScope(null, 'all'), 'emp-1', {
          type: 'SALARY',
          amount: '30000',
        }),
      ).rejects.toThrow(/salaries:write/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('makeEmployee', () => {
    const makeDto = {
      gender: 'MALE',
      designationId: 'des-1',
      departmentId: 'dep-1',
      statusId: 'status-probation',
      joiningDate: '2026-03-01',
    } as never;

    beforeEach(() => {
      prisma.user.findFirst = vi.fn().mockResolvedValue({
        role: { permissions: [] },
        employee: null,
      });
      prisma.employee.create = vi.fn().mockResolvedValue(employeeRow());
    });

    it('creates the profile and its job history', async () => {
      await service.makeEmployee(
        SUPER,
        new BranchScope(null, 'all'),
        'emp-1',
        makeDto,
      );
      expect(prisma.employee.create.mock.calls[0][0].data).toMatchObject({
        userId: 'emp-1',
        joiningDate: new Date('2026-03-01T00:00:00.000Z'),
        salary: null,
      });
      expect(jobHistory.start).toHaveBeenCalled();
      expect(audit.record.mock.calls[0][0]).toMatchObject({
        entityType: 'Employee',
        action: AuditAction.CREATED,
      });
    });

    it('refuses an account that already is an employee', async () => {
      prisma.user.findFirst.mockResolvedValue({
        role: { permissions: [] },
        employee: { userId: 'emp-1' },
      });
      await expect(
        service.makeEmployee(
          SUPER,
          new BranchScope(null, 'all'),
          'emp-1',
          makeDto,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('is 404 outside the actor branches, and never for yourself', async () => {
      prisma.user.findFirst.mockResolvedValue(null);
      await expect(
        service.makeEmployee(
          MANAGER,
          new BranchScope(null, [GUL]),
          'emp-1',
          makeDto,
        ),
      ).rejects.toThrow(NotFoundException);
      await expect(
        service.makeEmployee(
          SUPER,
          new BranchScope(null, 'all'),
          SUPER.id,
          makeDto,
        ),
      ).rejects.toThrow(ForbiddenException);
    });
  });
});
