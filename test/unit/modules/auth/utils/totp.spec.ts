import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totpCode,
  totpStep,
  totpUri,
  verifyTotp,
} from '../../../../../src/modules/auth/utils/totp.js';

// RFC 6238 appendix B: SHA-1 secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890'));

describe('TOTP', () => {
  it.each([
    [59, '94287082'],
    [1111111109, '07081804'],
    [1111111111, '14050471'],
    [1234567890, '89005924'],
    [2000000000, '69279037'],
    [20000000000, '65353130'],
  ])('matches the RFC 6238 test vector at %i seconds', (seconds, code) => {
    const step = totpStep(new Date(seconds * 1000));
    expect(totpCode(RFC_SECRET, step, 8)).toBe(code);
  });

  it('round-trips base32 and ignores case, spaces and padding', () => {
    const bytes = Buffer.from('hello authenticator');
    const text = base32Encode(bytes);
    expect(base32Decode(text)).toEqual(bytes);
    expect(base32Decode(` ${text.toLowerCase()}== `)).toEqual(bytes);
    expect(() => base32Decode('not base32!')).toThrow();
  });

  it('makes 160-bit secrets', () => {
    expect(base32Decode(generateTotpSecret())).toHaveLength(20);
    expect(generateTotpSecret()).not.toBe(generateTotpSecret());
  });

  it('accepts the current code and one step of clock drift either way', () => {
    const at = new Date('2026-12-02T10:00:15Z');
    const now = totpStep(at);
    for (const step of [now - 1, now, now + 1]) {
      expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, step), { at })).toBe(
        step,
      );
    }
    expect(
      verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now - 2), { at }),
    ).toBeNull();
    expect(
      verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, now + 2), { at }),
    ).toBeNull();
  });

  it('never accepts a step already used, nor anything but six digits', () => {
    const at = new Date('2026-12-02T10:00:15Z');
    const now = totpStep(at);
    const code = totpCode(RFC_SECRET, now);
    expect(verifyTotp(RFC_SECRET, code, { at, lastUsedStep: now })).toBeNull();
    expect(verifyTotp(RFC_SECRET, code, { at, lastUsedStep: now - 1 })).toBe(
      now,
    );
    expect(verifyTotp(RFC_SECRET, '12345', { at })).toBeNull();
    expect(verifyTotp(RFC_SECRET, 'abcdef', { at })).toBeNull();
    // Spaces from "123 456" style display are fine.
    expect(
      verifyTotp(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, { at }),
    ).toBe(now);
  });

  it('builds the otpauth link authenticator apps read', () => {
    const uri = new URL(
      totpUri('JBSWY3DPEHPK3PXP', 'rahim@example.com', 'Salamat POS & ERP'),
    );
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.host).toBe('totp');
    expect(decodeURIComponent(uri.pathname)).toBe(
      '/Salamat POS & ERP:rahim@example.com',
    );
    expect(Object.fromEntries(uri.searchParams)).toEqual({
      secret: 'JBSWY3DPEHPK3PXP',
      issuer: 'Salamat POS & ERP',
      algorithm: 'SHA1',
      digits: '6',
      period: '30',
    });
  });
});
