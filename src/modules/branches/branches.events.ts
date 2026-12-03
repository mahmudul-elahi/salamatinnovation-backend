/** Emitted after a branch is created (in-process, @nestjs/event-emitter). */
export const BRANCH_CREATED_EVENT = 'branch.created';

export interface BranchCreatedEvent {
  branchId: string;
  code: string;
  name: string;
  /** Who created it; null outside a request (seed, scripts). */
  createdById: string | null;
}
