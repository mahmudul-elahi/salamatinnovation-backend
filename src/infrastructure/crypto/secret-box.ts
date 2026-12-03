import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
} from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.schema.js';

interface Key {
  id: string;
  key: Buffer;
}

const VERSION = 'v1';

/** 32 bytes from a secret string (HKDF-SHA256), labelled for this use. */
function deriveKey(secret: string, label: string): Buffer {
  return Buffer.from(
    hkdfSync('sha256', secret, 'salamat-secret-box', label, 32),
  );
}

/** Short id of a key, stored with each value so the right key opens it. */
function keyId(key: Buffer): string {
  return createHash('sha256').update(key).digest('hex').slice(0, 8);
}

/**
 * Encrypts secrets kept in the database (authenticator-app secrets, secret
 * settings) with AES-256-GCM. A sealed value is
 * `v1.<keyId>.<iv>.<ciphertext>.<tag>` (base64url), so a database dump alone
 * reveals nothing, and tampering is detected.
 *
 * The key is ENCRYPTION_KEY, or one derived from JWT_SECRET when that is not
 * set. Both are kept for opening, so setting ENCRYPTION_KEY later does not
 * lock out values sealed before.
 */
@Injectable()
export class SecretBox {
  private readonly logger = new Logger(SecretBox.name);
  private readonly keys: Key[];

  constructor(config: ConfigService<Env, true>) {
    const configured = config.get('ENCRYPTION_KEY', { infer: true });
    const derived = deriveKey(
      config.get('JWT_SECRET', { infer: true }),
      'from-jwt-secret',
    );
    const keys = [
      ...(configured ? [deriveKey(configured, 'encryption-key')] : []),
      derived,
    ];
    this.keys = keys.map((key) => ({ id: keyId(key), key }));

    if (
      !configured &&
      config.get('NODE_ENV', { infer: true }) === 'production'
    ) {
      this.logger.warn(
        '[CRYPTO] ENCRYPTION_KEY is not set; database secrets use a key derived from JWT_SECRET. Set ENCRYPTION_KEY.',
      );
    }
  }

  seal(plaintext: string): string {
    const { id, key } = this.keys[0];
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return [
      VERSION,
      id,
      iv.toString('base64url'),
      ciphertext.toString('base64url'),
      cipher.getAuthTag().toString('base64url'),
    ].join('.');
  }

  /** Whether a stored value is sealed (as opposed to older plain text). */
  static isSealed(value: string): boolean {
    return value.startsWith(`${VERSION}.`) && value.split('.').length === 5;
  }

  /**
   * Opens a sealed value, or returns a value stored before sealing began as
   * it is. For columns that started out as plain text (NID, TIN).
   */
  openOrPlain(value: string): string {
    return SecretBox.isSealed(value) ? this.open(value) : value;
  }

  /** Throws if the value was changed, or sealed with a key no longer known. */
  open(sealed: string): string {
    const [version, id, iv, ciphertext, tag] = sealed.split('.');
    const entry = this.keys.find((k) => k.id === id);
    if (version !== VERSION || !entry || !iv || !ciphertext || !tag) {
      throw new Error('Sealed value is malformed or its key is unknown');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      entry.key,
      Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64url')),
      decipher.final(),
    ]).toString('utf8');
  }
}
