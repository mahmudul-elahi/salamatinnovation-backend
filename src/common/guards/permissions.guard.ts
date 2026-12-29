import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PERMISSIONS_KEY } from '../decorators/permissions.decorator.js';
import type { AuthenticatedUser } from '../types/authenticated-user.js';

/** Requests that change nothing. */
const READS = ['GET', 'HEAD', 'OPTIONS'];

/**
 * Registered globally. Routes without `@RequirePermissions()` pass through;
 * routes with it require every listed permission. A sandbox API client can
 * only read, whatever its permissions say.
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const { user, method } = context
      .switchToHttp()
      .getRequest<{ user?: AuthenticatedUser; method: string }>();
    if (user?.readOnly && !READS.includes(method)) {
      throw new ForbiddenException({
        message: 'This is a sandbox key: it can read, but change nothing.',
        code: 'SANDBOX_READ_ONLY',
      });
    }

    const requiredPermissions = this.reflector.getAllAndOverride<
      string[] | undefined
    >(PERMISSIONS_KEY, [context.getHandler(), context.getClass()]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    if (!user) {
      return false;
    }

    if (user.isSuperAdmin) {
      return true;
    }

    return requiredPermissions.every((perm) => user.permissions.includes(perm));
  }
}
