import { describe, expect, it } from 'vitest';
import { Controller, Get, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RequirePermissions } from '../../../../src/common/decorators/permissions.decorator.js';
import { PermissionsGuard } from '../../../../src/common/guards/permissions.guard.js';

@Controller()
class TestController {
  @Get()
  open() {}

  @RequirePermissions('employees:read', 'employees:write')
  @Get()
  needsPermissions() {}
}

const userWith = (permissions: string[], isSuperAdmin = false) => ({
  id: 'u',
  email: 'u@example.com',
  name: 'U U',
  isSuperAdmin,
  role: isSuperAdmin ? null : { id: 'r', name: 'Store Manager' },
  permissions,
  branches: [],
});

function contextFor(
  handler: keyof TestController,
  user?: unknown,
  method = 'GET',
): ExecutionContext {
  return {
    getHandler: () => TestController.prototype[handler],
    getClass: () => TestController,
    switchToHttp: () => ({ getRequest: () => ({ user, method }) }),
  } as unknown as ExecutionContext;
}

describe('PermissionsGuard', () => {
  const guard = new PermissionsGuard(new Reflector());

  it('allows routes without permission metadata', () => {
    expect(guard.canActivate(contextFor('open'))).toBe(true);
  });

  it('lets a sandbox key read and change nothing', () => {
    const user = { ...userWith(['employees:read']), readOnly: true };
    expect(guard.canActivate(contextFor('open', user))).toBe(true);
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(() => guard.canActivate(contextFor('open', user, method))).toThrow(
        'sandbox key',
      );
    }
  });

  it('requires every listed permission', () => {
    expect(
      guard.canActivate(
        contextFor('needsPermissions', userWith(['employees:read'])),
      ),
    ).toBe(false);
    expect(
      guard.canActivate(
        contextFor(
          'needsPermissions',
          userWith(['employees:read', 'employees:write']),
        ),
      ),
    ).toBe(true);
  });

  it('lets the super admin through', () => {
    expect(
      guard.canActivate(contextFor('needsPermissions', userWith([], true))),
    ).toBe(true);
  });

  it('denies when there is no user', () => {
    expect(guard.canActivate(contextFor('needsPermissions'))).toBe(false);
  });
});
