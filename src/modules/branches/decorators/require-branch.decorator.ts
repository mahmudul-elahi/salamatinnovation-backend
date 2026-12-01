import { applyDecorators, SetMetadata } from '@nestjs/common';
import { ApiHeader } from '@nestjs/swagger';
import { BRANCH_HEADER } from '../branch-scope.js';

export const REQUIRE_BRANCH_KEY = 'requireBranch';

/**
 * The route works in one branch: the request must select one with the
 * `X-Branch-Id` header (users assigned to a single branch get it by default).
 */
export const RequireBranch = () =>
  applyDecorators(
    SetMetadata(REQUIRE_BRANCH_KEY, true),
    ApiHeader({
      name: BRANCH_HEADER,
      required: false,
      description:
        'Branch to work in. Required unless the user is assigned to exactly one branch.',
    }),
  );
