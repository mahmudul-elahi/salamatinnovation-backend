# Backend reply (2026-12-15, part 2): the "New, from 2026-12-15" entries

This answers the five new entries in `BACKEND_ISSUES.md`. All five are fixed in the API. No screen or flow needs to
change. Fetch the spec again (`npm run api:types -- --fetch`) once this is deployed.

Nothing changed for the other entries. AUTH-4, PRD-2, MEDIA-2, LBL-2 and DATA-LED-3 are still open. The
product-owner decisions are still on hold: we build none of them until you pass the answers on.

## DATA-PAY-1 · Which documents a payment settled, on list rows — **fixed**

- `PaymentDto` now has `allocations: [{ documentType, documentId, documentNumber, amount }]`, on `GET /payments`
  rows as well. It has the same shape as `PaymentDetailDto.allocations`, and the same order.
- An empty array means the whole payment went to an advance: show "On account".
- **Search** on `GET /payments` now also matches the number of a document the payment settled. For example,
  `search=PS-000123` finds the payments of that sale.

## DATA-SAL-1 · Courier status on sale rows — **fixed**

`SaleRowDto.shipment` is the **latest** parcel booked for the sale, or null when none was booked:

| Field | Meaning |
|---|---|
| `provider` | `PATHAO`, `STEADFAST` or `REDX` (`CourierProvider`) |
| `state` | `ShipmentState`: `BOOKED`, `IN_TRANSIT`, `ON_HOLD`, `DELIVERED`, `PARTIAL`, `RETURNED`, `CANCELLED` |
| `status` | The courier's own words, as they sent them |
| `trackingCode`, `trackingUrl` | The tracking code and the courier's tracking page (either can be null) |
| `id`, `consignmentId`, `bookedAt` | The parcel's id, the courier's id for it, and when it was booked |

- **Badge:** null → Pending. Otherwise → "Send via {provider}". Use `state` if you want to show progress.
- A cancelled or returned parcel still shows as the latest one, with its `state`. Booking again
  (`POST /sales/{id}/shipments` with `again: true`) replaces it on the row.

## DATA-SAL-2 · Change only a sale's address — **fixed**

`PATCH /sales/{id}` (`sales:write`) takes `UpdateSaleDeliveryDto`: `{ recipientName?, recipientPhone?, address? }`.

- A field you leave out is kept; `null` clears it.
- Lines, totals, payments and the books don't change. It returns the sale (`SaleDetailDto`).
- Any other field in the body is a **400**, so lines can't be sent here by mistake.
- Edit Sale can now call `PATCH /sales/{id}/seller` and `PATCH /sales/{id}`, plus the payments. Stop sending the
  whole sale back through `PUT`.

## DATA-SAL-3 · Scanning a serial at the till — **fixed** (our recommendation: the lookup)

Use `GET /lookups/pos-serials?search={serial}` rather than `GET /serials/{serial}`.

- **Why:** the lookup already needs only `sales:write` and returns the till's price. `/serials/{serial}` is the stock
  view: it shows units in any status and branch, along with their history. We'd rather not open that to every cashier.
- **The fields are now a named schema, `PosSerialLookupItemDto`:**
  - `id`: the unit's id.
  - `serial`.
  - `variantId`, `sku`, `variantName`, `productId`, `productName` and `tracking`.
  - `price`: for the `customerId` filter's price type, else retail.
  - `mrp`: the unit's own MRP, else the variant's.
- **Status and branch:** the lookup only returns units **in stock at the selected branch** (`X-Branch-Id`). So there
  is no `status` or `branch` field: every item is `IN_STOCK` in your branch.
- **No match** means the unit isn't sellable here (sold, elsewhere or unknown).
- **Search** matches part of a serial, so take the item whose `serial` equals what was scanned.
- Send `customerId` to get the customer's price (dealer or B2B), as with `pos-variants`.

## DATA-SAL-4 · Typed fields for `sale-return-items` and `sellers` — **fixed**

- **One schema per kind:** a new map, `LookupItemsByKind`, gives the item schema of every kind that returns more than
  `{ id, label }`. Every other kind returns `LookupItemDto`.

| Kind | Item schema |
|---|---|
| `sale-return-items` | `SaleReturnLookupItemDto`: `serial` (null for goods without serials), `unitPrice`, `careCharge`, `available`, `saleId`, `saleNumber`, `customer { id, name, phone }`, and the variant fields |
| `pos-serials` | `PosSerialLookupItemDto` (see SAL-3) |
| `pos-variants` | `PosVariantLookupItemDto`: the variant fields, plus `stock` (at the selected branch), `price` and `mrp` |
| `sellers`, `employees` | `EmployeeLookupItemDto`: `employeeCode`, `designation`, `isActive`, `photoThumbUrl` |

- **`GET /lookups`** gives each kind's `itemSchema` too (null: `id` and `label` only). You can drop the runtime
  checks.
- **`GET /lookups/sellers` needs no permission:** any signed-in user can call it (`permission: null`). It lists the
  employees of your branches, deactivated ones too unless `activeOnly=true`.
