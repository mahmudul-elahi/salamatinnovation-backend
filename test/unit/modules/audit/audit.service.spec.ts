import { EventEmitter2 } from '@nestjs/event-emitter';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuditAction } from '@prisma/client';
import { RequestContext } from '../../../../src/common/context/request-context.js';
import type { AuthenticatedUser } from '../../../../src/common/types/authenticated-user.js';
import type { PrismaService } from '../../../../src/database/prisma.service.js';
import {
  AuditService,
  diffChanges,
  displayValue,
} from '../../../../src/modules/audit/audit.service.js';

const viewer = (
  permissions: string[],
  isSuperAdmin = false,
): AuthenticatedUser => ({
  id: 'viewer',
  email: 'v@example.com',
  name: 'Viewer',
  isSuperAdmin,
  role: isSuperAdmin ? null : { id: 'r', name: 'R' },
  permissions,
  branches: [],
});

const inRequest = <T>(fn: () => T) =>
  RequestContext.run(
    { actorId: 'actor-1', ipAddress: '203.0.113.7', userAgent: 'curl/8' },
    fn,
  );

describe('displayValue', () => {
  it('turns snapshot values into text', () => {
    expect(displayValue(null)).toBeNull();
    expect(displayValue(undefined)).toBeNull();
    expect(displayValue(['b', 'a'])).toBe('a, b');
    expect(displayValue([])).toBeNull();
    expect(displayValue(true)).toBe('Yes');
    expect(displayValue(12)).toBe('12');
    expect(displayValue(new Date('2026-01-02T03:04:05Z'))).toBe(
      '2026-01-02T03:04:05.000Z',
    );
  });
});

describe('diffChanges', () => {
  it('lists only fields whose value changed', () => {
    expect(
      diffChanges(
        { name: 'Sales', description: null, permissions: ['b', 'a'] },
        { name: 'Sales', description: 'Floor', permissions: ['a', 'b'] },
      ),
    ).toEqual([{ field: 'description', oldValue: null, newValue: 'Floor' }]);
  });

  it('lists every value on creation and deletion', () => {
    expect(diffChanges({}, { name: 'Night', code: null })).toEqual([
      { field: 'name', oldValue: null, newValue: 'Night' },
    ]);
    expect(diffChanges({ name: 'Night' }, {})).toEqual([
      { field: 'name', oldValue: 'Night', newValue: null },
    ]);
  });
});

describe('AuditService', () => {
  let auditLog: Record<string, ReturnType<typeof vi.fn>>;
  let service: AuditService;

  beforeEach(() => {
    auditLog = {
      createMany: vi.fn(),
      findMany: vi.fn().mockResolvedValue([]),
      count: vi.fn().mockResolvedValue(0),
    };
    service = new AuditService(
      { auditLog } as unknown as PrismaService,
      new EventEmitter2(),
    );
  });

  const written = () =>
    auditLog.createMany.mock.calls[0][0].data as Record<string, unknown>[];

  it('records the actor, IP and user agent of the current request', async () => {
    await inRequest(() =>
      service.record({
        entityType: 'Role',
        entityId: 'role-1',
        entityLabel: 'Cashier',
        action: AuditAction.CREATED,
        after: { name: 'Cashier' },
      }),
    );
    expect(written()).toEqual([
      {
        entityType: 'Role',
        entityId: 'role-1',
        entityLabel: 'Cashier',
        action: AuditAction.CREATED,
        actorId: 'actor-1',
        ipAddress: '203.0.113.7',
        userAgent: 'curl/8',
        changes: [{ field: 'name', oldValue: null, newValue: 'Cashier' }],
        requiredPermission: null,
      },
    ]);
  });

  it('records system actions (no request) without an actor', async () => {
    await service.record({
      entityType: 'Role',
      entityId: 'role-1',
      action: AuditAction.DELETED,
    });
    expect(written()[0]).toMatchObject({ actorId: null, changes: [] });
  });

  it('lets the caller name the actor', async () => {
    await inRequest(() =>
      service.record({
        entityType: 'User',
        entityId: 'u1',
        action: AuditAction.PASSWORD_RESET,
        actorId: 'u1',
      }),
    );
    expect(written()[0].actorId).toBe('u1');
  });

  it('puts sensitive fields in an entry of their own', async () => {
    await service.record({
      entityType: 'Employee',
      entityId: 'e1',
      action: AuditAction.UPDATED,
      before: { status: 'Probation', salary: '1.00' },
      after: { status: 'Permanent', salary: '2.00' },
      sensitive: { salary: 'salaries:read' },
    });
    expect(written()).toEqual([
      expect.objectContaining({
        requiredPermission: null,
        changes: [
          { field: 'status', oldValue: 'Probation', newValue: 'Permanent' },
        ],
      }),
      expect.objectContaining({
        requiredPermission: 'salaries:read',
        changes: [{ field: 'salary', oldValue: '1.00', newValue: '2.00' }],
      }),
    ]);
  });

  it('writes only the sensitive entry when only a sensitive field changed', async () => {
    await service.record({
      entityType: 'Employee',
      entityId: 'e1',
      action: AuditAction.UPDATED,
      before: { status: 'Probation', salary: '1.00' },
      after: { status: 'Probation', salary: '2.00' },
      sensitive: { salary: 'salaries:read' },
    });
    expect(written()).toHaveLength(1);
    expect(written()[0].requiredPermission).toBe('salaries:read');
  });

  it('writes nothing for an update that changed nothing', async () => {
    await service.record({
      entityType: 'Role',
      entityId: 'role-1',
      action: AuditAction.UPDATED,
      before: { name: 'A' },
      after: { name: 'A' },
    });
    expect(auditLog.createMany).not.toHaveBeenCalled();
  });

  it('writes into the given transaction', async () => {
    const tx = { auditLog: { createMany: vi.fn() } };
    await service.record(
      { entityType: 'Role', entityId: 'r', action: AuditAction.DELETED },
      tx as never,
    );
    expect(tx.auditLog.createMany).toHaveBeenCalled();
    expect(auditLog.createMany).not.toHaveBeenCalled();
  });

  it('hides entries that need a permission the viewer lacks', async () => {
    await service.list(viewer(['audit_logs:read']), {}, 1, 20);
    expect(auditLog.findMany.mock.calls[0][0].where.AND[0].OR).toEqual([
      { requiredPermission: null },
      { requiredPermission: { in: ['audit_logs:read'] } },
    ]);

    await service.list(viewer([], true), {}, 1, 20);
    expect(auditLog.findMany.mock.calls[1][0].where.AND[0]).toEqual({});
  });

  it('searches the record name, who acted and the IP, next to the permission rule', async () => {
    await service.list(
      viewer(['audit_logs:read']),
      { search: '  Farhana ' },
      1,
      20,
    );
    const { AND } = auditLog.findMany.mock.calls[0][0].where;
    // The permission rule still applies to search results.
    expect(AND[0].OR).toHaveLength(2);
    expect(AND[1].OR).toEqual([
      { entityLabel: { contains: 'Farhana', mode: 'insensitive' } },
      { ipAddress: { contains: 'Farhana' } },
      {
        actor: {
          OR: [
            { name: { contains: 'Farhana', mode: 'insensitive' } },
            { email: { contains: 'Farhana', mode: 'insensitive' } },
          ],
        },
      },
    ]);

    await service.list(viewer([], true), { search: '   ' }, 1, 20);
    expect(auditLog.findMany.mock.calls[1][0].where.AND[1]).toEqual({});
  });

  it('filters by record, action, actor and time', async () => {
    const from = new Date('2026-12-01T00:00:00Z');
    await service.list(
      viewer([], true),
      {
        entityType: 'Role',
        entityId: 'r1',
        action: AuditAction.UPDATED,
        actorId: 'a1',
        from,
      },
      2,
      10,
    );
    const args = auditLog.findMany.mock.calls[0][0];
    expect(args.where).toMatchObject({
      entityType: 'Role',
      entityId: 'r1',
      action: AuditAction.UPDATED,
      actorId: 'a1',
      createdAt: { gte: from, lte: undefined },
    });
    expect(args).toMatchObject({ skip: 10, take: 10 });
  });
});
