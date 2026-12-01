import { ForbiddenException } from '@nestjs/common';
import type { Permission } from '../constants/permissions.constants.js';
import type { AuthenticatedUser } from '../types/authenticated-user.js';

/** Whether the user holds the permission (the super admin holds them all). */
export function hasPermission(
  user: AuthenticatedUser,
  permission: Permission,
): boolean {
  return user.isSuperAdmin || user.permissions.includes(permission);
}

/**
 * Stops privilege escalation through role management: a user may only grant
 * (put on a role, or give someone through a role) permissions they hold
 * themselves, and may only change roles or users whose permissions they
 * hold. The super admin may grant anything.
 */
export function assertCanGrant(
  actor: AuthenticatedUser,
  permissions: readonly string[],
): void {
  if (actor.isSuperAdmin) return;
  const missing = permissions.filter((p) => !actor.permissions.includes(p));
  if (missing.length > 0) {
    throw new ForbiddenException(
      `You cannot grant permissions you do not have: ${missing.join(', ')}`,
    );
  }
}
