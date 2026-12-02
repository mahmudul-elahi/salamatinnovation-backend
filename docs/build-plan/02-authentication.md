# Step 02: Authentication

**Status:** ✅ Done (gaps listed) · **Depends on:** 01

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
| Password-changed email | audit + security event | `PasswordChangeConfirmationJob` / `PasswordChangeConfirmationMail` |
| ⭐ Refresh tokens with rotation, passkeys, session list, session history | `/api/auth/refresh`, `/api/auth/passkey/*`, `/api/sessions/*` | — |

## Laravel behaviour to keep
- `check.email.config` middleware: forgot-password returns a clear error when mail isn't configured. NestJS: `PasswordService` should return 503 "Email is not set up" when SMTP isn't configured, after step 07 adds SMTP settings in the DB.
- A password-changed confirmation email is sent after a change or reset (Laravel `PasswordChangeConfirmationMail`). **Gap:** check that NestJS sends one; add it if not.

## Gaps
- [ ] Password-changed confirmation email (see above).
- [ ] Mail-configured check on forgot-password (after step 07).

## Frontend screens (checked 2026-12-02)
_From `salamatinnovation-frontend`; see [coverage/frontend.md](coverage/frontend.md). Items marked **New** have no Laravel equivalent._

- [x] `/signup` (self sign-up): **not built** (owner decision 2026-12-02: no sign-up for now). Accounts are created by invitation only (`POST /employees`, `POST /users`). The frontend should remove the page and its link from the login page, or turn it into "ask your administrator".
- [ ] **New** `general/settings/security`: "enforce two-factor sign-in for everyone" and a session timeout. Needs TOTP 2FA (enrol with a QR code, verify, recovery codes, a second step after the password or passkey) and an idle timeout that ends sessions with no activity for N minutes. Passkeys already count as two factors.

<!-- PARITY -->
## Laravel parity checklist

_Generated from the Laravel code; see [coverage](coverage/routes.md). Tick each box when NestJS covers it, or write "replaced by …" / "dropped: reason" next to it._

### Routes (4)

- [x] `POST /api/admin/logout` (ProfileController@logout) → POST /api/auth/logout
- [x] `POST /api/auth/confirm-password` (ConfirmPasswordController@confirmPassword) → POST /api/auth/reset-password
- [x] `POST /api/auth/forgot-password` (ForgotPasswordController@forgotPassword) → POST /api/auth/forgot-password (+ verify-otp)
- [x] `POST /api/auth/login` (LoginController@login) → POST /api/auth/login

### Tables (2)

- [ ] `password_reset_tokens` (legacy (no migration))
- [ ] `users`: User
