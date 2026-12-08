import {
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { SocialProvider } from '@prisma/client';
import { createPublicKey, type JsonWebKeyInput } from 'node:crypto';
import { ORDERS_SETTINGS } from '../settings/definitions/orders.settings.js';
import { SettingsService } from '../settings/settings.service.js';

/** A person the provider vouched for. */
export interface SocialIdentity {
  id: string;
  /** Lower case. */
  email: string | null;
  /** The provider confirmed they own it. */
  emailVerified: boolean;
  name: string | null;
}

type Json = Record<string, unknown>;

const APPLE = 'https://appleid.apple.com';

/**
 * Turns the token the storefront got from Google, Facebook or Apple into an
 * identity. The token must have been issued to this shop's app: one granted
 * to any other app must not sign anyone in here.
 */
@Injectable()
export class SocialVerifier {
  private readonly logger = new Logger(SocialVerifier.name);
  private readonly jwt = new JwtService();

  constructor(private readonly settings: SettingsService) {}

  async verify(
    provider: SocialProvider,
    token: string,
  ): Promise<SocialIdentity> {
    const s = await this.settings.get(ORDERS_SETTINGS);
    const check = {
      GOOGLE: s.googleClientId && (() => this.google(token, s.googleClientId!)),
      FACEBOOK:
        s.facebookAppId &&
        s.facebookAppSecret &&
        (() => this.facebook(token, s.facebookAppId!, s.facebookAppSecret!)),
      APPLE: s.appleClientId && (() => this.apple(token, s.appleClientId!)),
    }[provider];
    const name = provider[0] + provider.slice(1).toLowerCase();
    if (!check) {
      throw new ServiceUnavailableException(`${name} sign-in is not set up.`);
    }
    try {
      const { id, email, emailVerified, name } = await check();
      if (typeof id !== 'string' || !id) throw new Error('no id');
      return {
        id,
        email: typeof email === 'string' ? email.toLowerCase() : null,
        emailVerified: Boolean(email) && String(emailVerified) === 'true',
        name: typeof name === 'string' && name ? name.slice(0, 150) : null,
      };
    } catch (err) {
      this.logger.warn(
        `[STOREFRONT] ${name} sign-in refused: ${(err as Error).message}`,
      );
      throw new UnauthorizedException(
        `The ${name} sign-in could not be verified. Please try again.`,
      );
    }
  }

  private async google(token: string, clientId: string) {
    const info = await get('https://oauth2.googleapis.com/tokeninfo', {
      access_token: token,
    });
    if (info.aud !== clientId && info.azp !== clientId) {
      throw new Error('issued to another app');
    }
    const person = await get(
      'https://openidconnect.googleapis.com/v1/userinfo',
      { access_token: token },
    );
    return {
      id: person.sub,
      email: person.email,
      emailVerified: person.email_verified,
      name: person.name,
    };
  }

  private async facebook(token: string, appId: string, secret: string) {
    const { data } = await get('https://graph.facebook.com/debug_token', {
      input_token: token,
      access_token: `${appId}|${secret}`,
    });
    const info = data as Json | undefined;
    if (info?.is_valid !== true || String(info.app_id) !== appId) {
      throw new Error('invalid, or issued to another app');
    }
    const person = await get('https://graph.facebook.com/me', {
      fields: 'id,name,email',
      access_token: token,
    });
    // Facebook only returns addresses the person confirmed.
    return { ...person, emailVerified: true } as Json;
  }

  private async apple(token: string, clientId: string) {
    const decoded = this.jwt.decode<{ header: { kid?: string } } | null>(
      token,
      { complete: true },
    );
    const { keys } = await get(`${APPLE}/auth/keys`, {});
    const key = (keys as (JsonWebKeyInput['key'] & { kid: string })[]).find(
      (k) => k.kid === decoded?.header.kid,
    );
    if (!key) throw new Error('unknown signing key');
    const claims = await this.jwt.verifyAsync<Json>(token, {
      publicKey: createPublicKey({ key, format: 'jwk' }).export({
        type: 'spki',
        format: 'pem',
      }),
      algorithms: ['RS256'],
      issuer: APPLE,
      audience: clientId,
    });
    return {
      id: claims.sub,
      email: claims.email,
      emailVerified: claims.email_verified,
      name: null,
    };
  }
}

async function get(url: string, query: Record<string, string>): Promise<Json> {
  const response = await fetch(
    `${url}?${new URLSearchParams(query).toString()}`,
    { signal: AbortSignal.timeout(10_000) },
  );
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return (await response.json()) as Json;
}
