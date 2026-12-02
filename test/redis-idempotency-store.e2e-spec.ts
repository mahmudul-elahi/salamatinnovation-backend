import type { IdempotencyStorage } from '@nestjs/idempotency';
import { idempotencyStoreContract } from '@nestjs/idempotency/testing';
import { RedisService } from '../src/infrastructure/redis/redis.service.js';
import { RedisIdempotencyStore } from '../src/infrastructure/redis/redis-idempotency.store.js';

// Runs the official IdempotencyStore contract (locks, records, expiry, stale
// owners, concurrency) against a real Redis from docker-compose.yml. The
// expiry cases wait in real time.

const config = {
  get: (key: string) =>
    ({
      REDIS_HOST: process.env.REDIS_HOST ?? 'localhost',
      REDIS_PORT: Number(process.env.REDIS_PORT ?? 6379),
      REDIS_PASSWORD: process.env.REDIS_PASSWORD || undefined,
    })[key],
};

describe('RedisIdempotencyStore (IdempotencyStore contract)', () => {
  const redis = new RedisService(config as never);
  const storage = {
    registerSource: () => undefined,
  } as unknown as IdempotencyStorage;
  const store = new RedisIdempotencyStore(redis, storage);

  afterAll(async () => {
    await redis.onModuleDestroy();
  });

  for (const testCase of idempotencyStoreContract(() => store, {
    concurrent: true,
  })) {
    it(testCase.name, testCase.run, 20_000);
  }
});
