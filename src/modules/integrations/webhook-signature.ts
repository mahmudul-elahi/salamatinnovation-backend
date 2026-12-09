import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** How old a signed delivery may be before a receiver should refuse it. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

/** A new signing secret, shown once. */
export const newWebhookSecret = (): string =>
  `whsec_${randomBytes(32).toString('base64url')}`;

const hmac = (secret: string, timestamp: number, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/**
 * The X-Webhook-Signature header: `t=<unix seconds>,v1=<hex HMAC-SHA256 of
 * "<t>.<raw body>" with the endpoint's secret>`.
 */
export const signWebhook = (
  secret: string,
  timestamp: number,
  body: string,
): string => `t=${timestamp},v1=${hmac(secret, timestamp, body)}`;

/**
 * What a receiver does: checks the signature and that it is recent. Kept
 * here so the docs and the tests describe the same check.
 */
export function verifyWebhookSignature(
  secret: string,
  header: string,
  body: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): boolean {
  const parts = new Map(
    header.split(',').map((part) => {
      const at = part.indexOf('=');
      return [part.slice(0, at).trim(), part.slice(at + 1).trim()] as const;
    }),
  );
  const timestamp = Number(parts.get('t'));
  const given = parts.get('v1');
  if (!Number.isInteger(timestamp) || !given) return false;
  if (Math.abs(nowSeconds - timestamp) > SIGNATURE_TOLERANCE_SECONDS) {
    return false;
  }
  const expected = Buffer.from(hmac(secret, timestamp, body));
  const actual = Buffer.from(given);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
