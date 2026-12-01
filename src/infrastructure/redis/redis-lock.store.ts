import { Injectable } from '@nestjs/common';
import {
  type LockAcquireResult,
  type LockStore,
  LocksStorage,
} from '@nestjs/locks';
import { RedisService } from './redis.service.js';

// Takes the key only if it is free (NX), and draws the fencing token in the
// same script, after the check, so concurrent callers cannot both win.
const ACQUIRE_SCRIPT = `
if redis.call('SET', KEYS[1], ARGV[1], 'NX', 'PX', ARGV[2]) then
  return redis.call('INCR', KEYS[2])
end
return 0`;

// Compare-and-set on the owner: a stale holder cannot touch a lock that
// expired and was taken over.
const RENEW_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('PEXPIRE', KEYS[1], ARGV[2])
end
return 0`;

const RELEASE_SCRIPT = `
if redis.call('GET', KEYS[1]) == ARGV[1] then
  return redis.call('DEL', KEYS[1])
end
return 0`;

const lockKey = (key: string) => `locks:key:${key}`;
/** Store-wide and never reset, so tokens grow across releases and expiries. */
const FENCING_COUNTER_KEY = 'locks:fencing-token';

/**
 * `@nestjs/locks` store on the app's Redis, so `@OnOneInstance()` jobs and
 * `Locks.withLock()` exclude every instance, not just one process. Expiry is
 * measured by Redis (`PX`), so instance clocks do not matter.
 *
 * Fencing tokens rely on the counter surviving restarts: keep Redis
 * persistence on (docker-compose.yml runs it with `--appendonly yes`) and use
 * `maxmemory-policy noeviction` in production.
 */
@Injectable()
export class RedisLockStore implements LockStore {
  constructor(
    private readonly redis: RedisService,
    storage: LocksStorage,
  ) {
    storage.registerSource(this);
  }

  async acquire(
    key: string,
    owner: string,
    ttl: number,
  ): Promise<LockAcquireResult> {
    const token = (await this.redis.client.eval(
      ACQUIRE_SCRIPT,
      2,
      lockKey(key),
      FENCING_COUNTER_KEY,
      owner,
      String(ttl),
    )) as number;
    return token > 0
      ? { acquired: true, fencingToken: token }
      : { acquired: false };
  }

  async renew(key: string, owner: string, ttl: number): Promise<boolean> {
    const renewed = (await this.redis.client.eval(
      RENEW_SCRIPT,
      1,
      lockKey(key),
      owner,
      String(ttl),
    )) as number;
    return renewed === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    const released = (await this.redis.client.eval(
      RELEASE_SCRIPT,
      1,
      lockKey(key),
      owner,
    )) as number;
    return released === 1;
  }
}
