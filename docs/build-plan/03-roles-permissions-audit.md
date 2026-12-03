# Step 03: Roles, permissions, audit log

**Status:** ✅ Done (completed 2026-12-03) · **Depends on:** 02

## What exists
- Permission catalog in code (`src/common/constants/permissions.constants.ts`), synced to the DB by the seed.
- `/api/roles` CRUD, `GET /api/permissions`, one super admin, a "can't grant what you don't hold" rule.
- Global `JwtAuthGuard` → `PermissionsGuard` → `BranchContextGuard`.
- Audit log of every change and security event; `GET /api/audit-logs` with filters and text `search` (record name, who acted, IP).
- Role members: `POST /api/roles/:id/members` gives several accounts a role (step 06); `GET /api/roles/:id/member-candidates` lists who could be given it; `GET /api/users?roleId=` lists its members.

## How Laravel did it (for reference)
- `AuthorizeMiddleware` cached the user's roles and permissions and defined a Gate for each permission. `PermissionMiddleware` **derived the permission from the route name** (`products.store` → `create_products`; see `Http/Middleware/Traits/RouteToPermissionStringTrait.php`). The app admin bypassed everything.
- `allowed_resource`: `get_authorized()` could limit a permission to specific record ids (`app/Helpers/General/AuthorizeHelper.php`).
- Roles were many-to-many with users (`role_user`). `POST landlord/attach-user-role/{role}` and `PATCH landlord/detach-user-role/{user}` managed it.
- 558 permissions in 91 groups (`database/seeders/Permission/PermissionSeeder.php`).
- No audit log.

## Gaps vs Laravel
- [x] **Permission catalog:** the mechanism is done (catalog in code, `module` groups like Laravel's `group_name`, synced by the seed). Each later step adds its own permissions from [coverage/permissions.md](coverage/permissions.md) as part of its own checklist, so this is no longer a step-03 item.
- [x] Laravel `support/role-without-users`: it lists **accounts**, not roles (active accounts other than yourself and the admin, minus those already given the role), for the "add members to a role" picker. Built as `GET /api/roles/:id/member-candidates` (`users:read`, branch-scoped, searchable, paged).
- [x] **Multiple roles per user:** decided **one role per account** (2026-12-03). The plan recommended it and the frontend's account and employee forms already pick a single role. Step 30 merges the roles of any Laravel user who had several into one role (check with `SELECT user_id, COUNT(*) FROM role_user GROUP BY user_id HAVING COUNT(*) > 1`); change this only if the owner wants several roles per person.
- [x] Bulk attach users to a role (Laravel `attach-user-role`): `POST /api/roles/:id/members` `{ userIds }`, built in step 06. Detach is replaced: every account has exactly one role, so it is changed, not removed.
- [x] **Record-level limits** (`allowed_resource`): dropped. No Laravel screen uses it; branch scope (`X-Branch-Id`) covers the per-shop limits that exist. A later step adds record-level rules only if a screen needs them.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] `general/audit-logs` text search: `GET /api/audit-logs?search=` matches the record name, the name or email of who acted, and the IP address, combined with the other filters. (Searching inside the changed values is not supported; a trigram index can be added if the log grows large.)

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (8)

- [x] `GET /api/admin/landlord/roles` (RoleController@index) → /api/roles
- [x] `POST /api/admin/landlord/roles` (RoleController@store) → /api/roles
- [x] `DELETE /api/admin/landlord/roles/{role}` (RoleController@destroy) → /api/roles
- [x] `GET /api/admin/landlord/roles/{role}` (RoleController@show) → /api/roles
- [x] `PUT|PATCH /api/admin/landlord/roles/{role}` (RoleController@update) → /api/roles
- [x] `GET /api/admin/landlord/support/permissions` (RoleController@permission) → GET /api/permissions
- [x] `GET /api/admin/landlord/support/role-without-users` (RoleController@roleWithoutUser) → GET /api/roles/:id/member-candidates
- [x] `GET /api/admin/landlord/support/roles` (RoleController@index) → GET /api/roles

### Tables (4)

- [x] `permission_role` → `role_permissions`
- [x] `permissions`: Permission/Permission → `permissions` (synced from the code catalog)
- [x] `role_user` → `users.roleId` (one role per account; see above)
- [x] `roles`: Role/Role → `roles`

### Permissions (4)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_roles` → `roles:write`
- [x] `delete_roles` → `roles:write` (deleting is part of managing roles; no separate permission)
- [x] `update_roles` → `roles:write`
- [x] `view_roles` → `roles:read`

</details>
