import { describe, expect, it } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import { assertCanGrant } from '../../../../src/common/authorization/can-grant.js';
import type { AuthenticatedUser } from '../../../../src/common/types/authenticated-user.js';

const actor = (
  permissions: string[],
  isSuperAdmin = false,
): AuthenticatedUser => ({
  id: 'a',
  email: 'a@example.com',
  name: 'A A',
  isSuperAdmin,
  role: isSuperAdmin ? null : { id: 'r', name: 'R' },
  permissions,
  branches: [],
});

describe('assertCanGrant', () => {
  it('allows permissions the actor holds', () => {
    expect(() =>
      assertCanGrant(actor(['roles:write', 'employees:read']), [
        'employees:read',
      ]),
    ).not.toThrow();
    expect(() => assertCanGrant(actor([]), [])).not.toThrow();
  });

  it('refuses permissions the actor lacks, naming them', () => {
    expect(() =>
      assertCanGrant(actor(['roles:write']), [
        'roles:write',
        'employees:write',
      ]),
    ).toThrow(
      new ForbiddenException(
        'You cannot grant permissions you do not have: employees:write',
      ),
    );
  });

  it('lets the super admin grant anything', () => {
    expect(() =>
      assertCanGrant(actor([], true), ['branches:access_all']),
    ).not.toThrow();
  });
});
