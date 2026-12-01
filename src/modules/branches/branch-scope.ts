import { BadRequestException } from '@nestjs/common';
import type { Permission } from '../../common/constants/permissions.constants.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';

/** Request header that selects the branch a request works in. */
export const BRANCH_HEADER = 'X-Branch-Id';

const ACCESS_ALL_BRANCHES: Permission = 'branches:access_all';

/** Whether the user works in every branch without being assigned to it. */
export function hasAllBranchAccess(user: AuthenticatedUser): boolean {
  return user.isSuperAdmin || user.permissions.includes(ACCESS_ALL_BRANCHES);
}

/**
 * Which branch a request works in, and which branches the user may touch.
 * Built per request by `BranchContextGuard`; read it with `@CurrentBranch()`.
 *
 * Every query on a branch-scoped table goes through it:
 * - reads filter with `where()`;
 * - writes take their `branchId` from `require()`;
 * - a record loaded by id is checked with `canAccess(record.branchId)`.
 */
export class BranchScope {
  constructor(
    /** The selected branch, or null when the request selected none. */
    readonly branchId: string | null,
    /** `'all'`, or the ids of the active branches the user is assigned to. */
    readonly accessible: 'all' | readonly string[],
  ) {}

  get hasAllAccess(): boolean {
    return this.accessible === 'all';
  }

  canAccess(branchId: string): boolean {
    return this.accessible === 'all' || this.accessible.includes(branchId);
  }

  /** The selected branch; for writes and branch-local reads. */
  require(): string {
    if (!this.branchId) {
      throw new BadRequestException(
        `Select a branch with the ${BRANCH_HEADER} header.`,
      );
    }
    return this.branchId;
  }

  /**
   * Prisma `where` fragment for reads: the selected branch, or else every
   * branch the user may access (no filter for users who access all).
   */
  where(): { branchId?: string | { in: string[] } } {
    if (this.branchId) return { branchId: this.branchId };
    if (this.accessible === 'all') return {};
    return { branchId: { in: [...this.accessible] } };
  }
}
