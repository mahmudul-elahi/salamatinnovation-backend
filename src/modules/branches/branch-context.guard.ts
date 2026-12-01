import {
  BadRequestException,
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { isUUID } from 'class-validator';
import type { Request } from 'express';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  BRANCH_HEADER,
  BranchScope,
  hasAllBranchAccess,
} from './branch-scope.js';
import { BranchesService } from './branches.service.js';
import type { BranchScopedRequest } from './decorators/current-branch.decorator.js';
import { REQUIRE_BRANCH_KEY } from './decorators/require-branch.decorator.js';

/**
 * Registered globally, after `JwtAuthGuard`. For an authenticated request it
 * resolves the branch the request works in and attaches a `BranchScope`:
 *
 * - `X-Branch-Id` header: must be a branch the user is assigned to (or any
 *   active branch for users with access to all), otherwise 403.
 * - no header: the user's only branch if they are assigned to exactly one,
 *   otherwise none.
 *
 * Routes marked `@RequireBranch()` are rejected with 400 when no branch is
 * selected. Assignments come from the cached auth user, which is invalidated
 * whenever a user's assignments or a branch's status change.
 */
@Injectable()
export class BranchContextGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly branches: BranchesService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context
      .switchToHttp()
      .getRequest<Request & BranchScopedRequest & { user?: RequestUser }>();
    const user = request.user;
    if (!user) {
      // @Public() route: nothing to scope.
      return true;
    }

    const accessible = hasAllBranchAccess(user)
      ? ('all' as const)
      : user.branches.map((b) => b.id);
    const branchId = await this.selectBranch(
      request.get(BRANCH_HEADER),
      accessible,
    );
    const scope = new BranchScope(branchId, accessible);
    request.branchScope = scope;

    const required = this.reflector.getAllAndOverride<boolean | undefined>(
      REQUIRE_BRANCH_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (required) {
      scope.require();
    }
    return true;
  }

  private async selectBranch(
    header: string | undefined,
    accessible: 'all' | string[],
  ): Promise<string | null> {
    if (!header) {
      return accessible !== 'all' && accessible.length === 1
        ? accessible[0]
        : null;
    }

    if (!isUUID(header)) {
      throw new BadRequestException(`${BRANCH_HEADER} must be a branch ID.`);
    }
    const allowed =
      accessible === 'all'
        ? await this.branches.isActive(header)
        : accessible.includes(header);
    if (!allowed) {
      throw new ForbiddenException('You do not have access to this branch.');
    }
    return header;
  }
}
