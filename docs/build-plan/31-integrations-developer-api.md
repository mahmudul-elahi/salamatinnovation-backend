# Step 31: Integrations hub and developer API

**Status:** ⬜ · **Depends on:** 03, 07, 10 · **Source:** frontend only (no Laravel equivalent)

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
- [ ] Every connection the owner confirmed shows its real status, and the courier and chat steps use it.
- [ ] Developer API keys and webhooks work end to end, or the owner decided not to offer them.
