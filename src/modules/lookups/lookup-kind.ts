import type { Permission } from '../../common/constants/permissions.constants.js';
import type { AuthenticatedUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';

/** One choice in a select box. */
export interface LookupItem {
  id: string;
  /** What the select box shows. */
  label: string;
  /** Anything else the picker needs (code, photo, type…). */
  [extra: string]: unknown;
}

export interface LookupRequest {
  /** Trimmed; undefined when empty. */
  search?: string;
  limit: number;
  /** Fetch these (the values already chosen) instead of searching. */
  ids?: string[];
  /** Kind-specific filters from the query string, e.g. branchId. */
  filters: Record<string, string | undefined>;
  user: AuthenticatedUser;
  scope: BranchScope;
}

/**
 * A list for select boxes (Laravel `selected/*`). The module that owns the
 * data defines it and registers it with `LookupRegistry` (see
 * `lookups.module.ts`), so `GET /lookups/:kind` serves it.
 */
export interface LookupKind {
  /** URL name, e.g. "payment-methods". */
  kind: string;
  description: string;
  /** Needed to use it; any signed-in user when left out. */
  permission?: Permission;
  /** Query parameters it reads besides search, limit and ids. */
  filters?: Record<string, string>;
  /**
   * The DTO of each item, when the kind returns more than id and label.
   * Published in the spec under its class name, in LookupItemsByKind.
   */
  item?: new () => object;
  find(request: LookupRequest): Promise<LookupItem[]>;
}
