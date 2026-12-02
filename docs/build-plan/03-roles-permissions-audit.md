# Step 03: Roles, permissions, audit log

**Status:** ✅ Done (gaps below) · **Depends on:** 02

## What exists
- Permission catalog in code (`src/common/constants/permissions.constants.ts`), synced to the DB by the seed.
- `/api/roles` CRUD, `GET /api/permissions`, one super admin, a "can't grant what you don't hold" rule.
- Global `JwtAuthGuard` → `PermissionsGuard` → `BranchContextGuard`.
- Audit log of every change and security event; `GET /api/audit-logs`.

## How Laravel did it (for reference)
- `AuthorizeMiddleware` cached the user's roles and permissions and defined a Gate for each permission. `PermissionMiddleware` **derived the permission from the route name** (`products.store` → `create_products`; see `Http/Middleware/Traits/RouteToPermissionStringTrait.php`). The app admin bypassed everything.
- `allowed_resource`: `get_authorized()` could limit a permission to specific record ids (`app/Helpers/General/AuthorizeHelper.php`).
- Roles were many-to-many with users (`role_user`). `POST landlord/attach-user-role/{role}` and `PATCH landlord/detach-user-role/{user}` managed it.
- 558 permissions in 91 groups (`database/seeders/Permission/PermissionSeeder.php`).
- No audit log.

## Gaps vs Laravel
- [ ] **Permission catalog:** add every permission from [coverage/permissions.md](coverage/permissions.md) when its step is built (each step lists its own). Group them with the `module` field, as Laravel's `group_name` did.
- [ ] `GET /api/roles?withoutUsers=true` (Laravel `support/role-without-users`, used to pick a role for a new user).
- [ ] **Multiple roles per user:** Laravel allowed several roles per user; NestJS has one `roleId` per employee. ⚠️ Owner decision: keep one role (simpler, recommended; merge roles during migration) or add `UserRole` many-to-many. Check production data in step 30: `SELECT user_id, COUNT(*) FROM role_user GROUP BY user_id HAVING COUNT(*) > 1`.
- [x] Bulk attach users to a role (Laravel `attach-user-role`): `POST /api/roles/:id/members` `{ userIds }`, built in step 06. Detach is replaced: every account has exactly one role, so it is changed, not removed.
- [ ] **Record-level limits** (`allowed_resource`): not used by any current screen as far as the code shows. Don't port unless a step needs it.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] `general/audit-logs` has no text search; the API ignores `search`. Add `search` (matches the record label, actor name and email) to `GET /audit-logs`.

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
- [ ] `GET /api/admin/landlord/support/role-without-users` (RoleController@roleWithoutUser)
- [x] `GET /api/admin/landlord/support/roles` (RoleController@index) → GET /api/roles

### Tables (4)

- [ ] `permission_role`
- [ ] `permissions`: Permission/Permission
- [ ] `role_user`
- [ ] `roles`: Role/Role

### Permissions (4)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_roles` → `roles:write`
- [ ] `delete_roles` → `roles:delete`
- [ ] `update_roles` → `roles:write`
- [ ] `view_roles` → `roles:read`

</details>
