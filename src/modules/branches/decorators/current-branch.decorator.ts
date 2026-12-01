import {
  createParamDecorator,
  type ExecutionContext,
  InternalServerErrorException,
} from '@nestjs/common';
import type { BranchScope } from '../branch-scope.js';

export interface BranchScopedRequest {
  branchScope?: BranchScope;
}

/** The request's `BranchScope`, set by `BranchContextGuard`. */
export const CurrentBranch = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): BranchScope => {
    const scope = ctx
      .switchToHttp()
      .getRequest<BranchScopedRequest>().branchScope;
    if (!scope) {
      // Only happens on a @Public() route, which has no user to scope.
      throw new InternalServerErrorException(
        '@CurrentBranch() used on a route without an authenticated user.',
      );
    }
    return scope;
  },
);
