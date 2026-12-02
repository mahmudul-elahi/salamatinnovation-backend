# Step 04: Branches (Laravel shops, warehouses, online stores)

**Status:** ✅ Done (gaps below) · **Depends on:** 03

## Mapping
| Laravel | NestJS |
|---|---|
| `tenants` (`slug, name, is_ecommerce, status`) | `branches` (`code, name, address, phone, email, timezone, isActive`) |
| Shop = tenant with `is_ecommerce = false` (`landlord/setting/shops`) | `Branch` with `type = STORE` |
| Warehouse = the same list (`selected/warehouses` = active non-online tenants) | Same branches; ⭐ add `type = WAREHOUSE` for stock-only places |
| Online store = tenant with `is_ecommerce = true` (`landlord/setting/ecommerces`), created with its own `company_logo`, `company_icon`, `company_name` settings | `Branch` with `type = ONLINE` + branch settings (step 07) |
| `X-domain` header → `DomainTenantFinder` → `Tenant::makeCurrent()` | `X-Branch-Id` header → `BranchContextGuard` |
| Global `TenantScope` + `BelongToTenant` (auto-fills `tenant_id`, 403 on another shop) | `BranchScope` (`where`, `require`, `canAccess`) |
| `tenant_user` pivot, `EnsureUserBelongsToTenant`, rule `UserBelongsToTenant` | `user_branches`, `BranchContextGuard` |
| App admin sees all | super admin or `branches:access_all` |
| `supplier_tenant` (supplier ↔ shops) | step 11 |
| `selected/shops` (only the user's own shops for employees), `selected/ecommerces`, `selected/warehouses` | `GET /api/lookups/branches?type=` (step 07) |

## Gaps vs Laravel
- [ ] `enum BranchType { STORE WAREHOUSE ONLINE }` and `Branch.type` (default `STORE`). Filter lists by type.
- [ ] Online-store branches: creating one seeds its branch settings (logo, icon, name; step 07).
- [ ] `slug` on Branch (Laravel tenants had a unique slug; the storefront page URLs use it: `app/public/pages/{tenantSlug}/{pageSlug}/blocks`, step 27).
- [ ] `PATCH /api/branches/:id` `{ isActive }` covers Laravel `change-status` for shops and online stores; confirm the frontend uses it.
- [ ] Branch-level settings (`landlord/setting/shop-settings/{tenant?}`): step 07.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [ ] **New** The e-commerce screens edit content for two storefronts, **Salamat** and **Tekzo** (`platform: "salamat" | "tekzo"`): SEO, about-us pages, policy texts. Recommended: a storefront is an `ONLINE` branch (gap above) with a unique `slug` (`salamat`, `tekzo`), and steps 07, 27 and 32 key their content by it.
- [ ] `general/settings/store-financials` lists shops and online stores (name, phone, email, logo, status): the same branches, filtered by type.

- [ ] `GET /branches` has no `isActive` filter, so the frontend filters the current page in the browser (wrong totals and paging). Add `isActive` to `BranchListQueryDto`.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (12)

- [ ] `GET /api/admin/landlord/setting/ecommerces` (EcommerceController@index)
- [ ] `POST /api/admin/landlord/setting/ecommerces` (EcommerceController@store)
- [ ] `PATCH /api/admin/landlord/setting/ecommerces/change-status/{ecommerce}` (EcommerceController@updateStatus)
- [ ] `DELETE /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@destroy)
- [ ] `GET /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@show)
- [ ] `PUT|PATCH /api/admin/landlord/setting/ecommerces/{ecommerce}` (EcommerceController@update)
- [x] `GET /api/admin/landlord/setting/shops` (ShopController@index) → /api/branches
- [x] `POST /api/admin/landlord/setting/shops` (ShopController@store) → /api/branches
- [x] `PATCH /api/admin/landlord/setting/shops/change-status/{shop}` (ShopController@updateStatus) → /api/branches
- [x] `DELETE /api/admin/landlord/setting/shops/{shop}` (ShopController@destroy) → /api/branches
- [x] `GET /api/admin/landlord/setting/shops/{shop}` (ShopController@show) → /api/branches
- [x] `PUT|PATCH /api/admin/landlord/setting/shops/{shop}` (ShopController@update) → /api/branches

### Tables (2)

- [ ] `tenant_user`
- [ ] `tenants`: Tenant/Tenant

### Permissions (12)

<details><summary>Laravel permission → suggested NestJS permission</summary>

- [ ] `create_ecommerces` → `branches:write`
- [ ] `create_shops` → `branches:write`
- [ ] `delete_ecommerces` → `branches:delete`
- [ ] `delete_shops` → `branches:delete`
- [ ] `ecommerce_update_status` → `branches:write`
- [ ] `shop_update_status` → `branches:write`
- [ ] `update_ecommerces` → `branches:write`
- [ ] `update_shop_settings` → `branches:write`
- [ ] `update_shops` → `branches:write`
- [ ] `view_ecommerces` → `branches:read`
- [ ] `view_shop_settings` → `branches:read`
- [ ] `view_shops` → `branches:read`

</details>
