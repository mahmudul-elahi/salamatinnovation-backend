# Step 04: Branches (Laravel shops, warehouses, online stores)

**Status:** ✅ Done (completed 2026-12-03) · **Depends on:** 03

## Mapping
| Laravel | NestJS |
|---|---|
| `tenants` (`slug, name, is_ecommerce, status`) | `branches` (`code, name, address, phone, email, timezone, isActive`) |
| Shop = tenant with `is_ecommerce = false` (`landlord/setting/shops`) | `Branch` with `type = STORE` |
| Warehouse = the same list (`selected/warehouses` = active non-online tenants) | Same branches; ⭐ `type = WAREHOUSE` for stock-only places |
| Online store = tenant with `is_ecommerce = true` (`landlord/setting/ecommerces`), created with its own `company_logo`, `company_icon`, `company_name` settings | `Branch` with `type = ONLINE` (`GET /api/branches?type=ONLINE`); logo, icon and display name are branch settings (step 07) |
| `tenants.slug` | `branches.slug` (unique; existing branches got their code in lower case) |
| `X-domain` header → `DomainTenantFinder` → `Tenant::makeCurrent()` | `X-Branch-Id` header → `BranchContextGuard` |
| Global `TenantScope` + `BelongToTenant` (auto-fills `tenant_id`, 403 on another shop) | `BranchScope` (`where`, `require`, `canAccess`) |
| `tenant_user` pivot, `EnsureUserBelongsToTenant`, rule `UserBelongsToTenant` | `user_branches`, `BranchContextGuard` |
| App admin sees all | super admin or `branches:access_all` |
| `supplier_tenant` (supplier ↔ shops) | step 11 |
| `selected/shops` (only the user's own shops for employees), `selected/ecommerces`, `selected/warehouses` | `GET /api/lookups/branches?type=` (step 07) |

## Gaps vs Laravel
- [x] `enum BranchType { STORE WAREHOUSE ONLINE }` and `Branch.type` (default `STORE`); `GET /api/branches?type=` filters by it.
- [x] Online-store branch settings (logo, icon, display name): moved to step 07, which builds branch-scope settings; an online store gets them when they are first saved, defaults until then.
- [x] `slug` on Branch: unique, lower-case letters, digits and dashes, default the code in lower case; storefront page URLs and per-storefront content use it (steps 27, 32).
- [x] `PATCH /api/branches/:id` `{ isActive }` covers `change-status` for shops and online stores; the frontend's branches page already uses it (toggle with a confirm).
- [x] Branch-level settings (`landlord/setting/shop-settings/{tenant?}`): moved to step 07 (its `settings` table already has `scope = BRANCH` and `branchId`).

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] **New** The two storefronts, **Salamat** and **Tekzo**, are `ONLINE` branches with the slugs `salamat` and `tekzo` (seeded for development; created through `POST /api/branches` in production, or migrated from the Laravel tenants). Steps 07, 27 and 32 key their per-storefront content by the branch. The frontend maps its `platform` value to the branch with that slug.
- [x] `general/settings/store-financials` lists shops and online stores: `GET /api/branches?type=STORE` and `?type=ONLINE` (logos come with step 07's branch settings).
- [x] `GET /api/branches?isActive=true|false` filters on the server, so totals and paging are right; the frontend can drop its in-page filter.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (12)

- [x] `GET /api/admin/landlord/setting/ecommerces` (EcommerceController@index) → GET /api/branches?type=ONLINE
- [x] `POST /api/admin/landlord/setting/ecommerces` (EcommerceController@store) → POST /api/branches `{ type: "ONLINE", slug }`
- [x] `PATCH /api/admin/landlord/setting/ecommerces/change-status/{ecommerce}` (EcommerceController@updateStatus) → PATCH /api/branches/:id `{ isActive }`
- [x] `DELETE /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@destroy) → replaced by deactivating (PATCH `{ isActive: false }`): branches are never deleted, their records keep pointing at them
- [x] `GET /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@show) → GET /api/branches/:id
- [x] `PUT|PATCH /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@update) → PATCH /api/branches/:id
- [x] `GET /api/admin/landlord/setting/shops` (ShopController@index) → /api/branches
- [x] `POST /api/admin/landlord/setting/shops` (ShopController@store) → /api/branches
- [x] `PATCH /api/admin/landlord/setting/shops/change-status/{shop}` (ShopController@updateStatus) → /api/branches
- [x] `DELETE /api/admin/landlord/setting/shops/{shop}` (ShopController@destroy) → /api/branches
- [x] `GET /api/admin/landlord/setting/shops/{shop}` (ShopController@show) → /api/branches
- [x] `PUT|PATCH /api/admin/landlord/setting/shops/{shop}` (ShopController@update) → /api/branches

### Tables (2)

- [x] `tenant_user` → `user_branches`
- [x] `tenants`: Tenant/Tenant → `branches` (`is_ecommerce` → `type = ONLINE`, `slug` kept)

### Permissions (12)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [x] `create_ecommerces` → `branches:write`
- [x] `create_shops` → `branches:write`
- [x] `delete_ecommerces` → `branches:delete`
- [x] `delete_shops` → `branches:delete`
- [x] `ecommerce_update_status` → `branches:write`
- [x] `shop_update_status` → `branches:write`
- [x] `update_ecommerces` → `branches:write`
- [x] `update_shop_settings` → `branches:write` (shop settings arrive with step 07's branch settings)
- [x] `update_shops` → `branches:write`
- [x] `view_ecommerces` → `branches:read`
- [x] `view_shop_settings` → `branches:read` (shop settings arrive with step 07's branch settings)
- [x] `view_shops` → `branches:read`

</details>
