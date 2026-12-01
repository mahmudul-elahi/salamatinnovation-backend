import { SetMetadata } from '@nestjs/common';
import type { Permission } from '../constants/permissions.constants.js';

export const PERMISSIONS_KEY = 'permissions';

/** Requires every listed permission. Names come from `PERMISSIONS`. */
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(PERMISSIONS_KEY, permissions);
