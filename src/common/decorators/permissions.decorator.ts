import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiExtension } from '@nestjs/swagger';
import type { Permission } from '../constants/permissions.constants.js';

export const PERMISSIONS_KEY = 'permissions';

/**
 * Requires every listed permission. Names come from `PERMISSIONS`. Also
 * published in the OpenAPI document as `x-permissions` on each operation, so
 * clients can read what a route needs; a method's list replaces its class's,
 * as in `PermissionsGuard`.
 */
export const RequirePermissions = (...permissions: Permission[]) =>
  applyDecorators(
    SetMetadata(PERMISSIONS_KEY, permissions),
    ApiExtension('x-permissions', permissions),
  );

/**
 * Documents a route whose permission depends on its input (for example the
 * direction of a payment), checked in the service. Published as
 * `x-permissions-any`: the caller needs at least one of them, and which one
 * the operation's description says. Not enforced here.
 */
export const PermissionsByInput = (...permissions: Permission[]) =>
  ApiExtension('x-permissions-any', permissions);
