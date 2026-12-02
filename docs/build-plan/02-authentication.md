# Step 02: Authentication

**Status:** ✅ Done · **Depends on:** 01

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
