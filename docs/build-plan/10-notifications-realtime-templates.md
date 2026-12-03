# Step 10: Notifications, realtime, email templates, languages

**Status:** ✅ Done (completed 2026-12-03; the frontend's bell, socket client and template editor are still to be built) · **Depends on:** 07

## Goal
In-app notifications, a WebSocket gateway for live updates, admin-editable email templates, and the language files the frontend loads.

## What exists
- **Realtime** (`src/infrastructure/realtime/`, `src/modules/realtime/`):
  - Socket.IO on the API's own port at path `/api/realtime`, WebSocket transport only, so a load balancer needs no sticky sessions. Browsers allowed by `CORS_ORIGINS` may connect.
  - `RedisIoAdapter` (set in `configureApp`) shares sockets across API instances through `@socket.io/redis-adapter`.
  - **Sign-in on connect** (`RealtimeGateway`): the browser sends its access token (`auth: { token }`, or an `Authorization: Bearer` header). It gets the same checks as HTTP: signature and expiry, live session, token version, and two-step sign-in when the organisation requires it. A refused connection says why in `connect_error` (`err.data.code`: `UNAUTHORIZED`, `MFA_ENROLLMENT_REQUIRED`, `UNAVAILABLE`).
  - **Rooms:** each socket joins `user:{id}`, `session:{sessionId}`, and `branch:{id}` for each of its branches (or `branches:all` for all-branch users). Clients send nothing yet; chat (step 29) adds rooms joined on request, with permission checks.
  - **Sending:** `RealtimeService.toUsers()` and `toBranch()` work from any process, including the worker, through `@socket.io/redis-emitter`. Pushes are best effort: anything a person must see is also stored.
  - **Closing:** ending a session (sign-out, revoke, password change) closes its sockets. A change to someone's role, branches, status or profile (`UsersService.invalidateAuthCache()`) closes all their sockets, so they reconnect with their current rights. The client reconnects on `disconnect` with reason `io server disconnect`, refreshing its token first if needed.
  - **Events sent:** `notification.new`, `notifications.read`, and `document.updated` (a document job's status and progress, so the downloads screen needs no polling).
- **Notifications** (`src/modules/notifications/`, table `notifications`):
  - `NotificationsService.notify(userIds, { type, title, body?, link?, data?, email? })` stores one row per active person, pushes `notification.new` to their tabs, and with `email: true` also sends the `notifications.notice` email.
  - `notifyPermission(permission, input, { branchId?, exceptUserId? })` reaches everyone holding a permission (the super admin included), optionally only in one branch.
  - Routes for the owner only: list (newest first; filter by read/unread, search, date range; with the total unread count), unread count, mark one read, mark all read, delete. Others' notifications are 404.
  - Reading in one tab sends `notifications.read` (`{ ids | all, unreadCount }`) to the person's other tabs.
  - Sent today:
    - `documents.ready` and `documents.failed` to whoever requested the document (step 09's events).
    - `branches.created` to holders of `branches:write` (except whoever created it), when Settings › Notifications › `notifyOnBranchCreate` is on.
  - Deleted after 90 days (nightly job, one instance).
- **Email templates** (`src/modules/email-templates/`, table `email_templates`):
  - The default version of each email is a definition in code, next to the feature that sends it (`defineEmailTemplate()`): key, group, name, description, placeholders (with a description, a sample, and whether it is required), subject and HTML body. Modules list theirs with `EmailTemplatesModule.forFeature([...])`.
  - `EmailTemplatesService.render(definition, values)` uses the administrator's saved version when there is one, fills `{placeholders}` (HTML-escaped in the body; one line in the subject), wraps the body in the shared layout (company name in the brand colour, contact footer), and makes the plain-text part from the HTML.
  - Common placeholders in every email: `{app_name}`, `{app_url}`, `{company_email}`, `{company_phone}` (company settings).
  - Templates so far: `auth.password_reset_otp`, `auth.password_changed`, `auth.password_reset`, `auth.mfa_enabled`, `auth.mfa_disabled`, `auth.mfa_reset`, `accounts.invite`, `notifications.notice`.
  - Saving checks the draft: unknown placeholders, missing required ones (the code, the link), a multi-line subject, and unsafe HTML (scripts, forms, frames, embeds, `on…=` handlers, `javascript:` links). It answers 400 `INVALID_EMAIL_TEMPLATE` listing every problem. Saves and resets are in the audit log (entity `EmailTemplate`).
  - Preview renders the saved version or an unsaved draft with sample values; nothing is sent.

| Endpoint | Permission |
|---|---|
| `GET /api/notifications[?status=read\|unread&search=&from=&to=&page=&limit=]`, `GET /api/notifications/unread-count` | signed in (your own) |
| `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, `DELETE /api/notifications/:id` | signed in (your own) |
| Socket.IO, path `/api/realtime` (`auth: { token }`) | signed in |
| `GET /api/email-templates[?group=]`, `GET /api/email-templates/:key`, `POST /api/email-templates/:key/preview` | `email_templates:read` |
| `PATCH /api/email-templates/:key`, `POST /api/email-templates/:key/reset` | `email_templates:write` |

## Decisions
- ⭐ **Defaults stay in code, only the administrator's versions are stored.** The plan had a `defaultBody` column refreshed by the seed. Instead, the table holds only saved versions, so a default changed in code takes effect at once, and "reset" deletes the row.
- ⭐ **One template per email, no template types.** Laravel's `template_types` + `templates` become keys with a group. Its `user_joined` template was never sent and is not ported. Its forgot-password email (a link) is the OTP email from step 02.
- **Placeholders are plain substitutions, no conditionals.** Values a template may not have are given in words instead ("Unknown device"). Laravel's `{receiver_name}` and `{button_url}` became named placeholders per email (`{name}`, `{setup_url}`…).
- **No logo in the email header.** Company logos are stored as WebP, which Outlook desktop does not show; the header shows the company name in the brand colour instead.
- **Sockets carry no secrets and no commands.** They only tell the browser that something changed; the browser reads the data from the API with its normal permission checks. So a socket that stays open a little after a permission change exposes nothing new, and is closed anyway.
- **The worker sends through Redis** (`@socket.io/redis-emitter`) and runs no socket server.
- **Languages are not ported.** The new frontend (Next.js) keeps its own strings and never calls `languages/{locale}`.
- **The SPA is hosted on its own** (static hosting or CDN), so `/`, `/login` and `/{any}` are not served by the API. `/register` was an old SaaS sign-up page and is not ported.
- **Fixed on the way:** revoking a session id that is not the caller's no longer marks it revoked in Redis (it could sign the real owner out for a minute, and now close their sockets).

## Laravel code to read
- `Common/Notification/NotificationController.php` (`app/notifications`, `read-notifications/{id}`, `notifications/read-all`), `Helpers/Notification/NotificationHelper.php`, Laravel `notifications` table
- `app/Notifications/Hrm/*` (announcement, event, leave status, attendance request status): used by step 23/22
- Broadcasting: Reverb, `routes/channels.php` (`chat-inbox`, `chat-conversation.{id}`), `BroadcastServiceProvider`, `POST api/admin/broadcasting/auth`
- Email templates: `Landlord/Template/TemplateController.php` (`GET landlord/templates/{typeId}`, `POST landlord/templates/{template}`, `PATCH templates/{template}`, `GET template-types`, `GET landlord/email-template-types`), models `Template` (`subject, default_content, custom_content, type, template_type_id`; `parse()` replaces `{tags}`) and `TemplateType` (`name, display_name, group_name`), tag classes in `app/Mail/Tags/*`, `Helpers/Notification/TagHelper.php`, layout `resources/views/mail/template.blade.php`
- Languages: `Common/Language/LanguageController.php` (`GET languages/{locale}` serves `lang/{locale}/*.php` as JSON), `lang/en/{auth,default,pagination,passwords,validation}.php`
- Web routes `/`, `login`, `register`, `{any}`: serve the Vue SPA (`resources/views/app.blade.php`)

## Laravel behaviour to match
- **Notifications:** list your own (newest first, with unread count), mark one read, mark all read.
- **Email templates:** each email (forgot password, password changed, user invitation, employee welcome, payslip, …) has a default body and an optional custom body that an admin can edit. Placeholders such as `{name}` and `{reset_link}` are replaced when sending. Templates are grouped by type.
- **Realtime:** private channels authorised for signed-in users; chat events (step 29).
- **Languages:** the SPA fetches `languages/en` for its UI strings.

## NestJS design
```prisma
model Notification { id String @id @default(uuid())  userId String  type String  title String  body String?  data Json?  readAt DateTime?  createdAt DateTime @default(now())  @@index([userId, readAt])  @@map("notifications") }
model EmailTemplate {
  id            String  @id @default(uuid())
  key           String  @unique /// "auth.password_reset", "users.invite", "employees.welcome", "payroll.payslip", ...
  group         String
  name          String
  subject       String
  defaultBody   String  /// from code; refreshed by the seed
  customSubject String?
  customBody    String?
  tags          String[] /// allowed placeholders, shown in the editor
  updatedBy     String?
  updatedAt     DateTime @updatedAt
  @@map("email_templates")
}
```
- `NotificationsService.notify(userIds, { type, title, body, data, email? })` saves rows, pushes `notification.new` over the gateway, and optionally sends an email.
- `RealtimeGateway`: `@nestjs/websockets` + socket.io + `@socket.io/redis-adapter`. JWT checked on connect. Rooms `user:{id}`, `branch:{id}`; feature rooms (chat) check permissions when joining.
- **Email templates:** each feature already owns its mail class (e.g. `auth/mail/password-reset-otp.mail.ts`). ⭐ Keep the code template as the default, and let `EmailTemplatesService.render(key, vars)` use the admin's custom version when present. Placeholders are HTML-escaped (`escape-html.ts`) and limited to the template's `tags`.
- **Languages:** the frontend owns its own translation files. If the Vue app still fetches `languages/{locale}`, serve the same JSON from `GET /api/languages/:locale` (static files from `assets/lang/`), or move the strings into the frontend build (recommended).
- **SPA hosting** (`/`, `login`, `register`, `{any}`): the frontend is deployed on its own (static hosting/CDN), not served by the API. `register` was an old SaaS sign-up page (`RegisterService`); don't port it unless the owners want public sign-up.

| Endpoint | Permission | Laravel |
|---|---|---|
| `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all` | signed in | `app/notifications`, `read-notifications/{id}`, `notifications/read-all` |
| WebSocket `/realtime` (JWT in handshake) | signed in | `broadcasting/auth` |
| `GET /api/email-templates?group=`, `GET /api/email-templates/:key`, `PATCH /api/email-templates/:key`, `POST /api/email-templates/:key/reset` | `email_templates:read`, `email_templates:write` | `template-types`, `landlord/email-template-types`, `landlord/templates/*`, `templates/{template}` |
| `GET /api/languages/:locale` (optional) | public | `languages/{locale}` |

## Tests
- **Unit:**
  - Every default template passes its own checks, and keys are unique.
  - Checks refuse unknown or missing required placeholders, scripts, handlers, `javascript:` links, forms and multi-line subjects.
  - Rendering: values escaped in HTML and plain in text, the saved version used, no header injection through the subject, preview errors listed.
  - HTML to text.
  - Senders (password reset, invitations, security notices) render through the templates.
  - Sessions: ending one closes its sockets; a session id that is not yours marks nothing.
  - Document jobs push `document.updated` (running, progress, done).
- **E2e** (`test/notifications-realtime.e2e-spec.ts`, real sockets on a free port):
  - Connections without a token or with a bad one are refused with `UNAUTHORIZED`; signing out closes the session's sockets and its token no longer connects.
  - `notify()` → row stored and pushed to the owner's tabs only. List, search and unread count work. Another user gets 404. Reading in one tab updates the other; read-all; delete.
  - A finished document sends `document.updated` and a `documents.ready` notification.
  - Email templates: list and group filter; 403 without the permission; 404 for an unknown key; a bad draft gets 400 with every problem; preview; save → used by `render()`; reset → default again; both in the audit log.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (14)

- [x] `GET /` (LandingController@index) → dropped: the frontend is hosted on its own
- [x] `POST /api/admin/broadcasting/auth` (BroadcastController@authenticate) → replaced by the access token in the socket handshake (`/api/realtime`)
- [x] `GET /api/admin/landlord/email-template-types` (TemplateController@index) → GET /api/email-templates
- [x] `POST /api/admin/landlord/templates/{template}` (TemplateController@update) → PATCH /api/email-templates/:key
- [x] `GET /api/admin/landlord/templates/{typeId}` (TemplateController@showTemplate) → GET /api/email-templates/:key
- [x] `GET /api/admin/template-types` (TemplateController@index) → GET /api/email-templates?group=
- [x] `PATCH /api/admin/templates/{template}` (TemplateController@update) → PATCH /api/email-templates/:key (reset: POST /api/email-templates/:key/reset)
- [x] `GET /api/app/notifications` (NotificationController@index) → GET /api/notifications
- [x] `PATCH /api/app/notifications/read-all` (NotificationController@markAllAsRead) → PATCH /api/notifications/read-all
- [x] `PATCH /api/app/read-notifications/{id}` (NotificationController@markAsRead) → PATCH /api/notifications/:id/read
- [x] `GET /languages/{locale}` (LanguageController@index) → dropped: the frontend keeps its own strings
- [x] `GET /login` (Closure) → dropped: the frontend is hosted on its own
- [x] `GET /register` (Closure) → dropped: old SaaS sign-up, not wanted
- [x] `GET /{any}` (Closure) → dropped: the frontend is hosted on its own

### Tables (3)

- [x] `notifications` → notifications (step 30 copies Laravel's `data.message` into `title`)
- [x] `template_types`: Template/TemplateType → replaced by template groups in code
- [x] `templates`: Template/Template → email_templates (only `custom_content` is copied; defaults live in code)
