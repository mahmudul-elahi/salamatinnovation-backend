# Security, Auth & RBAC Rules

## Authentication & Passwords
- **Token Format**: Standard JSON Web Tokens (JWT) using `@nestjs/jwt` and `passport-jwt`.
  - Access and refresh tokens use separate secrets and a `type` claim. Refresh tokens are single use (rotated through Redis by `jti`).
  - Tokens carry the user's `tokenVersion`; bump it (via `UsersService`) to revoke all sessions after a password change or security event.
- **Password Hashing**: Use `@node-rs/bcrypt` (or `bcrypt`) with a minimum cost salt rounds of 10.
- **Brute Force Protection**: Protect login and sensitive authentication endpoints with `@Throttle(AUTH_THROTTLE)` (Redis-backed `@nestjs/throttler`).
- **Secrets in logs**: Never log OTPs, tokens or passwords. Internal error details go to logs only, never to API responses. The same applies to audit log snapshots: never put password hashes, tokens or OTPs in them.
- **Audit log**: readable with `audit_logs:read` only (not branch-scoped: it is for owners and auditors). Entries holding sensitive values carry `requiredPermission` and are filtered by it.

## Role & Permission-Based Access Control (RBAC + PBAC)
- **Hybrid Security Model**:
  - **Super admin**: exactly one user (`User.isSuperAdmin`, TRUE for one row and NULL for all others; a unique index and CHECK constraints enforce it in the database). The super admin has no role, passes every permission check, works in every branch, and cannot be given a role. Created by the seed from `SUPER_ADMIN_EMAIL` / `SUPER_ADMIN_PASSWORD` (demo `admin@salamatinnovation.com` outside production).
  - **Roles**: runtime data, not code. The super admin (or anyone with `roles:write`) creates, edits and deletes roles via `/api/roles` and gives them to employees with `PATCH /api/employees/:id` (`roleId`). Every other user has exactly one role. Never reference a role by name or id in code, and never gate a route on a role: routes check permissions only.
  - **No privilege escalation**: outside the super admin, a user may only grant permissions they hold, and may only edit or delete roles, or create, edit or delete employees, whose permissions they hold (`assertCanGrant()` in `src/common/authorization/`).
  - **Salaries**: shown only with `salaries:read` (null otherwise) and set only with `salaries:write`, separate from `employees:*`. Never expose salary through another endpoint without that check.
  - **Own record**: people may change only their own name, email, phone and gender through the employees API; never their role, salary, status, branches or account status, and never delete or deactivate themselves.
  - **Employee management is branch-scoped**: you see and manage only employees in your branches and assign only branches you can access; on edit, an employee's branches outside your access are kept. Nobody can delete themselves.
  - **Permissions**: Fine-grained capability strings formatted as `resource:action` (e.g. `products:create`, `sales:checkout`, `sales:refund`, `inventory:transfer`, `reports:view`). They are code: the catalog is `PERMISSIONS` in `src/common/constants/permissions.constants.ts`, `@RequirePermissions()` only accepts names from it, and the app syncs it into the `permissions` table on startup. A new feature adds its permissions there; the super admin then puts them on roles (demo roles in `prisma/seeds/roles.seed.ts` may be updated for local development).
- **Authorization Enforcement**:
  - `JwtAuthGuard`, `PermissionsGuard` and `BranchContextGuard` are registered globally; just add `@RequirePermissions(...)` to a route (no `@UseGuards` needed).
  - Branch scope is enforced with `BranchScope` (below). Record ownership rules (e.g. a cashier may only void their own open sale) are written as plain checks in the service.
- **Multi-Branch Data Isolation** (one company, several branches):
  - Employees are assigned to branches (`UserBranch`, set by `branchIds` on `POST/PATCH /api/employees`). The super admin and users with the `branches:access_all` permission work in every branch without assignments.
  - Clients select the branch to work in with the `X-Branch-Id` header. A user assigned to exactly one branch gets it by default. `BranchContextGuard` (global) rejects a branch the user may not access with 403 and attaches a `BranchScope` to the request.
  - Handlers on branch-scoped data take `@CurrentBranch() scope: BranchScope` and pass it to the service. Reads filter with `where: { ...scope.where(), ... }`; writes set `branchId: scope.require()`; a record loaded by id is checked with `scope.canAccess(record.branchId)` (404 when false, so other branches' ids are not revealed). Mark endpoints that only make sense in one branch (checkout, cash drawer) with `@RequireBranch()`.
  - Never take a `branchId` for scoping from the request body or query; it comes from `BranchScope`.
  - Never allow a branch-scoped user to view or modify sales, inventory, or cash drawers of another branch.
