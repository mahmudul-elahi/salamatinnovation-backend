import { Injectable } from '@nestjs/common';
import {
  type IdempotencyAcquireResult,
  type IdempotencyStore,
  type IdempotencyStoredPayload,
  IdempotencyStorage,
} from '@nestjs/idempotency';
import { RedisService } from './redis.service.js';

// One Redis hash per key. An in-flight lock has `owner` and `fingerprint`; a
// completed record has `fingerprint` and `response` and no `owner`. Expiry is
// the hash's PEXPIRE, measured by Redis, so an expired lock or record reads
// as missing everywhere and instance clocks do not matter.

// Takes a free key in the same script that checks it, so of any number of
// concurrent callers exactly one wins; the others read what the winner wrote.
const ACQUIRE_SCRIPT = `
local found = redis.call('HMGET', KEYS[1], 'fingerprint', 'response')
if not found[1] then
  redis.call('HSET', KEYS[1], 'owner', ARGV[1], 'fingerprint', ARGV[2])
  redis.call('PEXPIRE', KEYS[1], ARGV[3])
  return {'acquired'}
end
if found[2] then
  return {'completed', found[1], found[2]}
end
return {'in-flight', found[1]}`;

// The next three are compare-and-sets on `owner`: a stale attempt whose lock
// expired and was taken over (or was already completed) changes nothing.
const COMPLETE_SCRIPT = `
if redis.call('HGET', KEYS[1], 'owner') ~= ARGV[1] then
  return 0
end
redis.call('HDEL', KEYS[1], 'owner')
redis.call('HSET', KEYS[1], 'response', ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;

const RELEASE_SCRIPT = `
if redis.call('HGET', KEYS[1], 'owner') ~= ARGV[1] then
  return 0
end
return redis.call('DEL', KEYS[1])`;

const EXTEND_SCRIPT = `
if redis.call('HGET', KEYS[1], 'owner') ~= ARGV[1] then
  return 0
end
return redis.call('PEXPIRE', KEYS[1], ARGV[2])`;

/** Keys are kept apart exactly: Redis keys are binary-safe and case-sensitive. */
const recordKey = (key: string) => `idempotency:${key}`;

/**
 * `@nestjs/idempotency` store on the app's Redis, so a retry that lands on
 * another instance still gets the first attempt's result instead of running
 * the handler twice (a second sale or payment). Use `maxmemory-policy
 * noeviction` in production: an evicted record would let a retry run again.
 */
@Injectable()
export class RedisIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly redis: RedisService,
    storage: IdempotencyStorage,
  ) {
    storage.registerSource(this);
  }

  async acquire(
    key: string,
    owner: string,
    fingerprint: string,
    lockTtl: number,
  ): Promise<IdempotencyAcquireResult> {
    const [state, storedFingerprint, response] = (await this.redis.client.eval(
      ACQUIRE_SCRIPT,
      1,
      recordKey(key),
      owner,
      fingerprint,
      String(lockTtl),
    )) as [string, string?, string?];

    if (state === 'acquired') return { state: 'acquired' };
    if (state === 'completed') {
      return {
        state: 'completed',
        fingerprint: storedFingerprint!,
        response: JSON.parse(response!) as IdempotencyStoredPayload,
      };
    }
    return { state: 'in-flight', fingerprint: storedFingerprint! };
  }

  async complete(
    key: string,
    owner: string,
    response: IdempotencyStoredPayload,
    ttl: number,
  ): Promise<boolean> {
    const done = (await this.redis.client.eval(
      COMPLETE_SCRIPT,
      1,
      recordKey(key),
      owner,
      JSON.stringify(response),
      String(ttl),
    )) as number;
    return done === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    const released = (await this.redis.client.eval(
      RELEASE_SCRIPT,
      1,
      recordKey(key),
      owner,
    )) as number;
    return released === 1;
  }

  async extend(key: string, owner: string, lockTtl: number): Promise<boolean> {
    const extended = (await this.redis.client.eval(
      EXTEND_SCRIPT,
      1,
      recordKey(key),
      owner,
      String(lockTtl),
    )) as number;
    return extended === 1;
  }
}
