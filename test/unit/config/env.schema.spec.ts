import { describe, expect, it } from 'vitest';
import { validateEnv } from '../../../src/config/env.schema.js';
import { runsWorkers } from '../../../src/workers.module.js';

const base = {
  DATABASE_URL: 'postgresql://localhost/db',
  JWT_SECRET: 'a'.repeat(32),
  JWT_REFRESH_SECRET: 'b'.repeat(32),
};

describe('validateEnv', () => {
  it('applies defaults and coerces types', () => {
    const env = validateEnv({
      ...base,
      PORT: '4000',
      MINIO_USE_SSL: 'true',
      REDIS_PASSWORD: '',
    });

    expect(env.PORT).toBe(4000);
    expect(env.MINIO_USE_SSL).toBe(true);
    expect(env.REDIS_PASSWORD).toBeUndefined();
    expect(env.JWT_EXPIRES_IN).toBe('15m');
    expect(env.WEBAUTHN_ORIGIN).toEqual([
      'http://localhost:3000',
      'http://localhost:5173',
    ]);
  });

  it('requires DATABASE_URL and both JWT secrets', () => {
    expect(() => validateEnv({})).toThrow(
      /DATABASE_URL[\s\S]*JWT_SECRET[\s\S]*JWT_REFRESH_SECRET/,
    );
  });

  it('rejects short or identical JWT secrets', () => {
    expect(() => validateEnv({ ...base, JWT_SECRET: 'short' })).toThrow(
      /at least 32/,
    );
    expect(() =>
      validateEnv({ ...base, JWT_REFRESH_SECRET: base.JWT_SECRET }),
    ).toThrow(/must differ/);
  });

  it('rejects malformed durations', () => {
    expect(() => validateEnv({ ...base, JWT_EXPIRES_IN: 'soon' })).toThrow(
      /duration/,
    );
  });

  it('rejects default MinIO credentials in production', () => {
    expect(() => validateEnv({ ...base, NODE_ENV: 'production' })).toThrow(
      /MinIO/,
    );
  });

  it('runs everything in one process unless APP_ROLE says otherwise', () => {
    expect(validateEnv(base).APP_ROLE).toBe('all');
    expect(validateEnv({ ...base, APP_ROLE: 'api' }).APP_ROLE).toBe('api');
    expect(() => validateEnv({ ...base, APP_ROLE: 'web' })).toThrow(/APP_ROLE/);
    // Queue workers run everywhere but in the HTTP-only API.
    expect(runsWorkers({ APP_ROLE: 'all' })).toBe(true);
    expect(runsWorkers({})).toBe(true);
    expect(runsWorkers({ APP_ROLE: 'worker' })).toBe(true);
    expect(runsWorkers({ APP_ROLE: 'api' })).toBe(false);
  });

  it('keeps telemetry off without both Observe keys, and checks the time zone', () => {
    const env = validateEnv({ ...base, OBSERVE_APP_KEY: '' });
    expect(env.OBSERVE_APP_KEY).toBeUndefined();
    expect(env.OBSERVE_SERVICE_ID).toBe('salamatinnovation-backend');
    expect(env.APP_TIMEZONE).toBe('Asia/Dhaka');
    expect(() => validateEnv({ ...base, APP_TIMEZONE: 'Mars/Base' })).toThrow(
      /APP_TIMEZONE/,
    );
  });
});
