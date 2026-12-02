# Step 02: Authentication

**Status:** ✅ Done (completed 2026-12-02) · **Depends on:** 01

## Goal
Safe staff sign-in. This replaces Laravel Sanctum (`routes/auth/index.php`, `app/Http/Controllers/Auth/*`).

## What exists
| Feature | NestJS | Laravel |
|---|---|---|
| Login (5/min) | `POST /api/auth/login` | `POST /api/auth/login` (5/min) |
| Forgot password | `POST /api/auth/forgot-password` → 6-digit code → `verify-otp` → `reset-password` | `forgot-password` (emailed link, `ForgotPasswordJob`) → `confirm-password` |
| Logout | `POST /api/auth/logout`, `logout-all` | `POST /api/admin/logout` |
| Current user | `GET /api/auth/me` (permissions + branches) | `AuthUserResource` in the login response |
| Change password | `POST /api/auth/change-password` | `PATCH /api/admin/change-password` (step 06 list) |
| Password-changed email | `SecurityNoticeService` email on change and reset (not on a first password), with time, device, IP | `PasswordChangeConfirmationJob` / `PasswordChangeConfirmationMail` |
| Mail-configured check | `forgot-password` answers 503 when email can't be delivered | `check.email.config` middleware |
| ⭐ Two-step sign-in | authenticator app (TOTP, RFC 6238), recovery codes, second sign-in step, admin reset; passkeys count as two-step | — |
| ⭐ Security settings | `GET/PATCH /api/settings/security`: require two-step sign-in for everyone, idle session timeout | — |
| ⭐ Refresh tokens with rotation, passkeys, session list, session history | `/api/auth/refresh`, `/api/auth/passkey/*`, `/api/sessions/*` | — |

## Laravel behaviour to keep
- [x] `check.email.config`: forgot-password says "Email is not set up" (503) when mail can't be delivered. Today that means no `SMTP_HOST` in production; step 07 extends `MailService.isConfigured()` to the SMTP settings stored in the database.
- [x] A confirmation email after a password change or reset (Laravel `PasswordChangeConfirmationMail`): `SecurityNoticeService`, also for two-step sign-in changes.

## How it is built
- **Two-step sign-in** (`MfaService`, `MfaController` at `/api/auth/mfa`): setup keeps the new secret in Redis for 10 minutes until a code confirms it; the secret is then stored sealed with `SecretBox` (AES-256-GCM, `ENCRYPTION_KEY`), with 10 recovery codes stored as SHA-256 hashes (`mfa_recovery_codes`). Login with a right password returns a 5-minute challenge for users with the app; `verify` takes an app code (one step of clock drift either way, each step accepted once: `users.totpLastStep` compare-and-set) or a recovery code (single use), 5 tries. Sessions record how they signed in (`PASSWORD`, `PASSWORD_TOTP`, `PASSWORD_RECOVERY_CODE`, `PASSKEY`) and access tokens carry `mfa`.
- **Enforcement** (`MfaEnrollmentGuard`, global, right after authentication): with `mfaRequired`, a password-only session reaches only `@AllowWithoutMfa()` routes; elsewhere 403 `MFA_ENROLLMENT_REQUIRED`. Setting up the app upgrades the current session and returns new tokens. Passkey registration is deliberately not open to such sessions: a stolen password must not be enough to add a "second factor".
- **Settings** (`SettingsModule`): the first slice of step 07's design (`settings` table, typed groups as Zod schemas, secrets sealed and shown as `••••`, audited changes, 30-second per-process cache). Only the `security` group exists so far.
- **Idle timeout** (`SessionService.isActive`): a cache miss also checks `lastActiveAt` against the timeout and ends idle sessions with `IDLE_TIMEOUT`; refresh goes through the same check.

## Gaps
- [ ] The frontend: handle `{ mfaRequired, mfaToken }` on login (code screen), `code: "MFA_ENROLLMENT_REQUIRED"` (setup screen with a QR code from `otpauthUrl`), the security settings tab, and the admin reset button.
- [ ] A super admin who loses the phone and the recovery codes has nobody above them to reset it: until a recovery command exists, clear `users.totpSecret`, `totpEnabledAt` and the `mfa_recovery_codes` rows in the database by hand.

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] `/signup` (self sign-up): **not built** (owner decision 2026-12-02: no sign-up for now). Accounts are created by invitation only (`POST /employees`, `POST /users`). The frontend should remove the page and its link from the login page, or turn it into "ask your administrator".
- [x] **New** `general/settings/security`: required two-step sign-in and the idle session timeout (`GET/PATCH /api/settings/security`), with authenticator-app two-step sign-in and recovery codes behind them (see "How it is built"). The timeout is an **idle** timeout (no request for N minutes), not a fixed session length.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (4)

- [x] `POST /api/admin/logout` (ProfileController@logout) → POST /api/auth/logout
- [x] `POST /api/auth/confirm-password` (ConfirmPasswordController@confirmPassword) → POST /api/auth/reset-password
- [x] `POST /api/auth/forgot-password` (ForgotPasswordController@forgotPassword) → POST /api/auth/forgot-password (+ verify-otp)
- [x] `POST /api/auth/login` (LoginController@login) → POST /api/auth/login

### Tables (2)

- [x] `password_reset_tokens` (legacy (no migration)) → replaced by single-use reset tokens in Redis (15 minutes; set-password links 7 days)
- [x] `users`: User → `users`
