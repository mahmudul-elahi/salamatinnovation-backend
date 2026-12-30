/** TTLs (milliseconds) and limits for the auth flows. */
export const OTP_TTL_MS = 10 * 60_000;
export const OTP_COOLDOWN_MS = 60_000;
export const OTP_MAX_ATTEMPTS = 5;
export const RESET_TOKEN_TTL_MS = 15 * 60_000;
/** How long the set-password link sent to a new employee stays valid. */
export const PASSWORD_SETUP_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;
export const PASSKEY_CHALLENGE_TTL_MS = 5 * 60_000;

/** How long a started authenticator-app setup waits for its first code. */
export const MFA_SETUP_TTL_MS = 10 * 60_000;
/** How long the second sign-in step waits for the code after the password. */
export const MFA_CHALLENGE_TTL_MS = 5 * 60_000;
/** Wrong codes allowed in one second step before the password is needed again. */
export const MFA_MAX_ATTEMPTS = 5;
/** Recovery codes made at a time. */
export const RECOVERY_CODE_COUNT = 10;
/** Name shown in authenticator apps next to the account. */
export const TOTP_ISSUER = 'Salamat POS & ERP';

/**
 * How long a refresh token still works after it was replaced. A page that is
 * left while it refreshes never stores the new token, so the next page sends
 * the old one again.
 */
export const REFRESH_REUSE_GRACE_MS = 30_000;

/** How long the per-request "is this session still active?" answer is cached. */
export const SESSION_STATE_CACHE_TTL_MS = 60_000;
/** Ended sessions are kept in the user's history for this long. */
export const SESSION_HISTORY_RETENTION_MS = 90 * 24 * 60 * 60_000;

/** Rate limit for sensitive, unauthenticated auth endpoints (per client IP). */
export const AUTH_THROTTLE = { default: { limit: 5, ttl: 60_000 } };

/**
 * Refreshes are counted per login session, not per address: the admin panel
 * refreshes from its own server, so everybody shares that one address. The
 * token is only read here, not checked; its session id cannot be guessed,
 * and a made-up one is refused by the route.
 */
export const REFRESH_THROTTLE = {
  default: {
    limit: 60,
    ttl: 60_000,
    getTracker: (req: Record<string, any>): string =>
      refreshSessionOf(req.body?.refreshToken) ?? String(req.ip),
  },
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The `sid` a refresh token claims, or null when it is not one. */
export function refreshSessionOf(token: unknown): string | null {
  if (typeof token !== 'string') return null;
  try {
    const { sid } = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString(),
    ) as { sid?: unknown };
    return typeof sid === 'string' && UUID.test(sid) ? `session:${sid}` : null;
  } catch {
    return null;
  }
}

export const RedisKeys = {
  otp: (email: string) => `otp:${email}`,
  otpAttempts: (email: string) => `otp_attempts:${email}`,
  otpCooldown: (email: string) => `otp_cooldown:${email}`,
  resetToken: (token: string) => `reset_token:${token}`,
  refreshToken: (jti: string) => `refresh_token:${jti}`,
  sessionState: (sessionId: string) => `session_state:${sessionId}`,
  passkeyRegistrationChallenge: (userId: string) =>
    `passkey_reg_challenge:${userId}`,
  passkeyAuthChallenge: (challenge: string) =>
    `passkey_auth_challenge:${challenge}`,
  mfaSetup: (userId: string) => `mfa_setup:${userId}`,
  mfaChallenge: (token: string) => `mfa_challenge:${token}`,
  mfaChallengeAttempts: (token: string) => `mfa_challenge_attempts:${token}`,
};
