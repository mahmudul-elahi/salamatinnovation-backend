import { describe, expect, it } from 'vitest';
import { SecretBox } from '../../../../src/infrastructure/crypto/secret-box.js';

const config = (values: Record<string, string | undefined>) =>
  ({
    get: (key: string) =>
      ({ JWT_SECRET: 'j'.repeat(32), NODE_ENV: 'test', ...values })[key],
  }) as never;

describe('SecretBox', () => {
  it('seals and opens, with a fresh IV every time', () => {
    const box = new SecretBox(config({ ENCRYPTION_KEY: 'k'.repeat(32) }));
    const a = box.seal('JBSWY3DPEHPK3PXP');
    const b = box.seal('JBSWY3DPEHPK3PXP');
    expect(a).not.toBe(b);
    expect(a).toMatch(/^v1\.[0-9a-f]{8}\./);
    expect(a).not.toContain('JBSWY3DPEHPK3PXP');
    expect(box.open(a)).toBe('JBSWY3DPEHPK3PXP');
  });

  it('detects tampering', () => {
    const box = new SecretBox(config({ ENCRYPTION_KEY: 'k'.repeat(32) }));
    const parts = box.seal('secret').split('.');
    parts[3] = Buffer.from('changed').toString('base64url');
    expect(() => box.open(parts.join('.'))).toThrow();
  });

  it('still opens values sealed before ENCRYPTION_KEY was set', () => {
    const before = new SecretBox(config({}));
    const sealed = before.seal('old secret');
    const after = new SecretBox(config({ ENCRYPTION_KEY: 'k'.repeat(32) }));
    expect(after.open(sealed)).toBe('old secret');
    // New values use the new key.
    expect(after.seal('x').split('.')[1]).not.toBe(sealed.split('.')[1]);
  });

  it('refuses values from an unknown key', () => {
    const one = new SecretBox(
      config({ ENCRYPTION_KEY: 'a'.repeat(32), JWT_SECRET: 'x'.repeat(32) }),
    );
    const other = new SecretBox(
      config({ ENCRYPTION_KEY: 'b'.repeat(32), JWT_SECRET: 'y'.repeat(32) }),
    );
    expect(() => other.open(one.seal('secret'))).toThrow(/unknown/);
  });
});

describe('SecretBox with columns that started as plain text', () => {
  const box = new SecretBox(config({ ENCRYPTION_KEY: 'k'.repeat(32) }));

  it('tells sealed values from plain ones', () => {
    expect(SecretBox.isSealed(box.seal('1990123456789'))).toBe(true);
    expect(SecretBox.isSealed('1990123456789')).toBe(false);
    expect(SecretBox.isSealed('v1.only.three')).toBe(false);
  });

  it('opens sealed values and passes older plain ones through', () => {
    expect(box.openOrPlain(box.seal('1990123456789'))).toBe('1990123456789');
    expect(box.openOrPlain('1990123456789')).toBe('1990123456789');
  });
});
