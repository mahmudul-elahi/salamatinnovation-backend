# Step 10: Notifications, realtime, email templates, languages

**Status:** ⬜ · **Depends on:** 07

## Goal
In-app notifications, a WebSocket gateway for live updates, admin-editable email templates, and the language files the frontend loads.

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
- E2e: notify → row saved and a socket client in `user:{id}` receives it; custom template used when set and default after reset; unknown placeholder rejected on save.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (14)

- [ ] `GET /` (LandingController@index)
- [ ] `POST /api/admin/broadcasting/auth` (BroadcastController@authenticate)
- [ ] `GET /api/admin/landlord/email-template-types` (TemplateController@index)
- [ ] `POST /api/admin/landlord/templates/{template}` (TemplateController@update)
- [ ] `GET /api/admin/landlord/templates/{typeId}` (TemplateController@showTemplate)
- [ ] `GET /api/admin/template-types` (TemplateController@index)
- [ ] `PATCH /api/admin/templates/{template}` (TemplateController@update)
- [ ] `GET /api/app/notifications` (NotificationController@index)
- [ ] `PATCH /api/app/notifications/read-all` (NotificationController@markAllAsRead)
- [ ] `PATCH /api/app/read-notifications/{id}` (NotificationController@markAsRead)
- [ ] `GET /languages/{locale}` (LanguageController@index)
- [ ] `GET /login` (Closure)
- [ ] `GET /register` (Closure)
- [ ] `GET /{any}` (Closure)

### Tables (3)

- [ ] `notifications`
- [ ] `template_types`: Template/TemplateType
- [ ] `templates`: Template/Template
