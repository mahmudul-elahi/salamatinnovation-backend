import { describe, expect, it } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  BranchScope,
  hasAllBranchAccess,
} from '../../../../src/modules/branches/branch-scope.js';
import type { AuthenticatedUser } from '../../../../src/common/types/authenticated-user.js';

const user = (
  roleName: string,
  permissions: string[] = [],
): AuthenticatedUser => ({
  id: 'u',
  email: 'u@example.com',
  name: 'U U',
  isSuperAdmin: roleName === 'super admin',
  role: roleName === 'super admin' ? null : { id: 'r', name: roleName },
  permissions,
  branches: [],
});

describe('hasAllBranchAccess', () => {
  it('is true for the super admin and for branches:access_all', () => {
    expect(hasAllBranchAccess(user('super admin'))).toBe(true);
    expect(
      hasAllBranchAccess(user('accountant', ['branches:access_all'])),
    ).toBe(true);
  });

  it('is false for everyone else', () => {
    expect(hasAllBranchAccess(user('manager', ['branches:read']))).toBe(false);
  });
});

describe('BranchScope', () => {
  it('filters reads to the selected branch', () => {
    const scope = new BranchScope('b1', ['b1', 'b2']);
    expect(scope.where()).toEqual({ branchId: 'b1' });
    expect(scope.require()).toBe('b1');
  });

  it('filters reads to every assigned branch when none is selected', () => {
    const scope = new BranchScope(null, ['b1', 'b2']);
    expect(scope.where()).toEqual({ branchId: { in: ['b1', 'b2'] } });
  });

  it('matches nothing for a user with no branches', () => {
    expect(new BranchScope(null, []).where()).toEqual({
      branchId: { in: [] },
    });
  });

  it('does not filter for users who access all branches', () => {
    const scope = new BranchScope(null, 'all');
    expect(scope.where()).toEqual({});
    expect(scope.hasAllAccess).toBe(true);
    expect(scope.canAccess('anything')).toBe(true);
  });

  it('requires a selected branch for writes', () => {
    expect(() => new BranchScope(null, 'all').require()).toThrow(
      BadRequestException,
    );
  });

  it('checks access to a loaded record', () => {
    const scope = new BranchScope('b1', ['b1']);
    expect(scope.canAccess('b1')).toBe(true);
    expect(scope.canAccess('b2')).toBe(false);
  });
});
