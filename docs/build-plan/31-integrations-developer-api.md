# Step 31: Integrations hub and developer API

**Status:** ✅ Done (2026-12-09) · **Depends on:** 03, 07, 10 · **Source:** frontend only (no Laravel equivalent)

## What exists
- `src/modules/integrations/`:
  - `integrations-hub.service.ts`: the connection list.
  - `api-clients.service.ts`: keys and `POST /auth/client-token`.
  - `webhook-endpoints.service.ts`: endpoints, test, deliveries, redeliver.
  - `webhook-dispatcher.service.ts`: outbox to deliveries, sending, retries, stopping, cleanup.
  - `webhook-sender.ts`: HTTPS POST with the SSRF guard from `safe-fetch.ts`.
  - `webhook-signature.ts`: pure, unit-tested.
  - `webhook-events.ts`: the event catalog.
  - The `webhooks` queue: `webhooks.processor.ts` in `IntegrationsWorkerModule`.
- `prisma/schema/integrations.prisma`, migration `20261221100000_integrations`. The migration also adds user kind `API_CLIENT` and login method `CLIENT_CREDENTIALS`.
- `AuditService.addWebhookEvent()`: audited changes write their webhook event in the same transaction.
- Tests: `test/unit/modules/integrations/webhooks.spec.ts` and `test/integrations.e2e-spec.ts` (sender faked).
- The design below is the original plan. Where they differ, the code and this part are right.

| Endpoint | Permission |
|---|---|
| `GET /api/integrations` | `integrations:read` |
| `GET/POST /api/api-clients`, `GET/PATCH /:id`, `POST /:id/rotate`, `POST /:id/revoke` | `api_clients:manage` |
| `POST /api/auth/client-token` | public (30 a minute) |
| `GET /api/webhook-endpoints/events`, `GET/POST /api/webhook-endpoints`, `GET/PATCH/DELETE /:id`, `POST /:id/{pause,resume,rotate-secret,test}`, `GET /:id/deliveries`, `POST /:id/deliveries/:deliveryId/redeliver` | `webhooks:manage` |

## Decisions
- ⚠️ **Owner decision (2026-12-09):** build the connection list, API keys and outgoing webhooks. No sales channels or accounting connections.
- **The connection list is computed, not stored.**
  - Each provider's status comes from its existing settings group: `chat`, `couriers`, `orders` (SSLCommerz, bKash), `sms`, `email`.
  - Last activity comes from conversations, shipments and online payments.
  - Statuses:
    - `DISCONNECTED`: nothing is filled in.
    - `WARNING`: some fields are filled in but not all, or there is a known problem (sandbox mode, no webhook secret, no payment method). `problem` says which.
    - `CONNECTED`: everything is filled in and no problem was found.
  - No `Integration` table. Credentials stay where steps 28 and 29 already keep them, encrypted, edited at `settingsPath`.
- **An API key is a service account.** Each key is a user of kind `API_CLIENT` with a role of its own and optional branches, so every endpoint's permission and branch checks apply unchanged.
  - The account cannot sign in with a password.
  - It is hidden from `/users`, and its role is hidden from `/roles`.
  - Its actions appear in the audit log under the key's name.
  - Its permissions and branches never exceed its maker's.
  - A key that can do more than you can cannot be edited or rotated by you.
  - No sandbox/production split: this server is one environment.
- **Tokens:** `POST /auth/client-token` returns an access token (lifetime `JWT_EXPIRES_IN`) and no refresh token. When it runs out, ask again.
  - Rotate and revoke end existing tokens at once (token version).
  - Each key keeps one login session, opened again after an idle timeout or "sign out everyone".
- **Outbox instead of `@nestjs/outbox`/`@nestjs/webhooks`.**
  - Audited changes (sales, orders, purchases, products, variants, contacts, shipments, payments) write a `webhook_outbox` row in their own transaction. A rolled-back change sends nothing.
  - `order.status_changed`, `order.paid` and `stock.changed` are written right after their commit (from the existing events).
  - Nothing is written when no active endpoint wants the event.
  - A 5-second job, on one instance, turns rows into deliveries.
- **Deliveries carry ids, not records.**
  - The body is `{ id, event, occurredAt, data: { id, label } }`, where `id` is the same on every redelivery.
  - The receiver reads the record through the API with its key, so a webhook never shows more than a key may see.
  - Each delivery is signed: `X-Webhook-Signature: t=<unix>,v1=<HMAC-SHA256(secret, "<t>.<body>")>`.
  - The signing secret is stored encrypted (it must be readable to sign) and shown once.
- **Retries:** 6 tries over about 15 minutes.
  - After 20 deliveries in a row fail all their tries, the endpoint becomes `FAILING` and stops.
  - Resuming it sets the failure count back to 0.
  - A test ping does not count towards stopping.
  - Delivery log kept 30 days.
- **Only public https addresses.** Webhook URLs must be https. Private and local addresses are refused when saving and again when connecting (DNS included). Redirects are not followed.
- `integrations:read` is not in any seeded role yet: the super admin has it, and the owner gives it out.


## Goal
One place to see and manage every outside connection (WhatsApp, Messenger, couriers, sales channels, accounting), and a developer API: keys for outside systems to call this API, and webhooks that tell outside systems when something happens here.

## Frontend screens
`/admin/general/integrations` with tabs `chat-channels`, `sales-channels`, `logistics-couriers`, `accounting-finance`, `developer-api` (types in `src/types/integrations.ts`, store `general/settings/useGlobalIntegrationsStore`):
- **Connection** per provider: `providerKey` (`whatsapp`, `woocommerce`, `pathao`…), `providerName`, `category`, `status` (`Connected`, `Disconnected`, `Sync_Warning`), `lastSyncedAt`, `accountName`, `metadata`.
- **API credentials** per environment (`sandbox`, `production`): `clientId`, a masked secret, `lastGeneratedAt` (generate / rotate).
- **Webhook endpoints:** `url`, `subscribedEvents[]`, `status` (`Active`, `Paused`, `Failing`), `failureCount`, `createdAt`.

## Decide first
- ⚠️ **Owner decision:** which **sales channels** (the frontend shows WooCommerce-style marketplaces) and **accounting/finance** connections are real. Build only the confirmed ones. Couriers (step 28) and chat channels (step 29) are real already.
- ⚠️ **Owner decision:** does anything outside need to call this API? If not, build only the connection list and keep the developer tab hidden.

## NestJS design
```prisma
/// One outside service this app talks to. Secrets are encrypted at rest
/// (AES-GCM with a key from the environment) and never returned.
model Integration {
  id            String   @id @default(uuid())
  providerKey   String   @unique /// pathao, steadfast, redx, whatsapp, messenger, instagram, ...
  category      IntegrationCategory /// CHAT, SALES_CHANNEL, COURIER, ACCOUNTING
  accountName   String?
  credentials   Bytes?   /// encrypted JSON
  settings      Json     @default("{}")
  status        IntegrationStatus /// CONNECTED, DISCONNECTED, WARNING
  lastSyncedAt  DateTime?
  lastError     String?
  updatedAt     DateTime @updatedAt
  @@map("integrations")
}
/// A key an outside system uses to call this API.
model ApiClient {
  id           String   @id @default(uuid())
  name         String
  environment  ApiEnvironment /// SANDBOX, PRODUCTION
  clientId     String   @unique
  secretHash   String   /// shown once on create or rotate
  permissions  String[] /// from the permission catalog; never more than the creator holds
  lastUsedAt   DateTime?
  revokedAt    DateTime?
  createdBy    String
  createdAt    DateTime @default(now())
  @@map("api_clients")
}
model WebhookEndpoint {
  id            String   @id @default(uuid())
  url           String   /// https only
  events        String[] /// e.g. sale.created, order.status_changed, stock.changed
  secretHash    String   /// signing secret, shown once
  status        WebhookStatus /// ACTIVE, PAUSED, FAILING
  failureCount  Int      @default(0)
  createdAt     DateTime @default(now())
  @@map("webhook_endpoints")
}
```
- Use `@nestjs/webhooks` to send signed webhooks and `@nestjs/outbox` so an event is sent only if its transaction committed. Retry with backoff; after 20 failed deliveries in a row the endpoint becomes `FAILING` and stops until someone resumes it. Keep a delivery log for 30 days.
- API clients get a token through `POST /api/auth/client-token` (client id + secret), with only their listed permissions and no branch beyond those they are given. Every call is in the audit log as the client.
- Steps 28 and 29 read their provider settings from `Integration` instead of environment variables where the owner wants to change them in the UI (credentials stay encrypted).

| Endpoint | Permission |
|---|---|
| `GET /api/integrations`, `PATCH /api/integrations/:key` (settings, credentials), `POST /:key/test`, `POST /:key/disconnect` | `integrations:read`, `integrations:write` |
| `/api/api-clients` list, create (returns the secret once), `POST /:id/rotate`, `DELETE /:id` | `api_clients:write` |
| `/api/webhook-endpoints` CRUD, `POST /:id/test`, `POST /:id/resume`, `GET /:id/deliveries` | `webhooks:write` |
| `GET /api/webhook-events` (the events a webhook can subscribe to) | `webhooks:write` |

## Tests
- E2e: a credential is never returned after saving; an API client cannot be given a permission its creator lacks; a sale created inside a rolled-back transaction sends no webhook; a failing endpoint is paused after the limit and resumes; webhook signatures verify with the shown secret.

## Done when
- [x] Every connection the owner confirmed shows its real status (computed from the courier, chat, payment, SMS and email settings).
- [x] Developer API keys and webhooks work end to end.
