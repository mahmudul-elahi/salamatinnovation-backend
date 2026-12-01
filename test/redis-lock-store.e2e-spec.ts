import { LocksStorage } from '@nestjs/locks';
import { lockStoreContract } from '@nestjs/locks/testing';
import { RedisService } from '../src/infrastructure/redis/redis.service.js';
import { RedisLockStore } from '../src/infrastructure/redis/redis-lock.store.js';

// Runs the official LockStore contract (expiry, fencing tokens, concurrency)
// against a real Redis from docker-compose.yml. The expiry cases wait in real
// time, so the suite takes about half a minute.

const config = {
  get: (key: string) =>
    ({
      REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
      REDIS_PORT: Number(process.env.REDIS_PORT ?? 6379),
      REDIS_PASSWORD: process.env.REDIS_PASSWORD || undefined,
    })[key],
};

describe('RedisLockStore (LockStore contract)', () => {
  const redis = new RedisService(config as never);
  const storage = {
    registerSource: () => undefined,
  } as unknown as LocksStorage;
  const store = new RedisLockStore(redis, storage);

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  for (const testCase of lockStoreContract(() => store, { concurrent: true })) {
    it(testCase.name, testCase.run, 20_000);
  }
});
