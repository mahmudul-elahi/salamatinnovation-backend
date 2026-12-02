import { describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { BranchContextGuard } from '../../../../src/modules/branches/branch-context.guard.js';
import type { BranchScope } from '../../../../src/modules/branches/branch-scope.js';
import type { BranchesService } from '../../../../src/modules/branches/branches.service.js';
import { RequireBranch } from '../../../../src/modules/branches/decorators/require-branch.decorator.js';
import type { RequestUser } from '../../../../src/common/types/authenticated-user.js';

const B1 = '11111111-1111-4111-8111-111111111111';
const B2 = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';

@Controller()
class TestController {
  @Get()
  open() {}

  @RequireBranch()
  @Get()
  branchLocal() {}
}

const userWith = (
  roleName: string,
  branchIds: string[],
  permissions: string[] = [],
): RequestUser => ({
  id: 'u',
  email: 'u@example.com',
  name: 'U U',
  isSuperAdmin: roleName === 'admin',
  role: roleName === 'admin' ? null : { id: 'r', name: roleName },
  permissions,
  branches: branchIds.map((id) => ({ id, code: id.slice(0, 3), name: id })),
  sessionId: 's',
  mfa: false,
});

function setup(activeBranches: string[] = [B1, B2, OTHER]) {
  const isActive = vi.fn(async (id: string) => activeBranches.includes(id));
  const guard = new BranchContextGuard(new Reflector(), {
    isActive,
  } as unknown as BranchesService);

  const run = async (
    handler: keyof TestController,
    user: RequestUser | undefined,
    header?: string,
  ) => {
    const request: { user?: RequestUser; branchScope?: BranchScope } & {
      get: (name: string) => string | undefined;
    } = {
      user,
      get: (name) => (name === 'X-Branch-Id' ? header : undefined),
    };
    const context = {
      getHandler: () => TestController.prototype[handler],
      getClass: () => TestController,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const allowed = await guard.canActivate(context);
    return { allowed, scope: request.branchScope };
  };
  return { run, isActive };
}

describe('BranchContextGuard', () => {
  it('skips public routes (no user)', async () => {
    const { run } = setup();
    expect(await run('open', undefined)).toEqual({
      allowed: true,
      scope: undefined,
    });
  });

  it('defaults to the only assigned branch', async () => {
    const { run } = setup();
    const { scope } = await run('branchLocal', userWith('cashier', [B1]));
    expect(scope?.branchId).toBe(B1);
    expect(scope?.accessible).toEqual([B1]);
  });

  it('selects nothing by default for users with several branches', async () => {
    const { run } = setup();
    const { scope } = await run('open', userWith('manager', [B1, B2]));
    expect(scope?.branchId).toBeNull();
    expect(scope?.where()).toEqual({ branchId: { in: [B1, B2] } });
  });

  it('selects an assigned branch from the header', async () => {
    const { run, isActive } = setup();
    const { scope } = await run('open', userWith('manager', [B1, B2]), B2);
    expect(scope?.branchId).toBe(B2);
    // Assignments come from the user; no lookup needed.
    expect(isActive).not.toHaveBeenCalled();
  });

  it('rejects a branch the user is not assigned to', async () => {
    const { run } = setup();
    await expect(
      run('open', userWith('manager', [B1, B2]), OTHER),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects a malformed header', async () => {
    const { run } = setup();
    await expect(
      run('open', userWith('manager', [B1]), 'not-a-uuid'),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('lets the super admin select any active branch, but not an inactive one', async () => {
    const { run } = setup([B1]);
    const { scope } = await run('open', userWith('admin', []), B1);
    expect(scope?.branchId).toBe(B1);
    expect(scope?.hasAllAccess).toBe(true);

    await expect(run('open', userWith('admin', []), B2)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('gives branches:access_all users every branch', async () => {
    const { run } = setup();
    const { scope } = await run(
      'open',
      userWith('accountant', [], ['branches:access_all']),
    );
    expect(scope?.branchId).toBeNull();
    expect(scope?.where()).toEqual({});
  });

  it('requires a branch on @RequireBranch() routes', async () => {
    const { run } = setup();
    await expect(
      run('branchLocal', userWith('manager', [B1, B2])),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      run('branchLocal', userWith('admin', [])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect((await run('branchLocal', userWith('admin', []), B1)).allowed).toBe(
      true,
    );
  });

  it('gives an unassigned user an empty scope', async () => {
    const { run } = setup();
    const { scope } = await run('open', userWith('cashier', []));
    expect(scope?.branchId).toBeNull();
    expect(scope?.accessible).toEqual([]);
  });
});
