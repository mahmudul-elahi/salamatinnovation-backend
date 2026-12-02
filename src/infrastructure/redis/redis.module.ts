import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { RedisLockStore } from './redis-lock.store.js';
import { RedisIdempotencyStore } from './redis-idempotency.store.js';

@Global()
@Module({
  // The lock and idempotency stores register themselves with LocksModule's
  // and IdempotencyModule's storage on construction.
  providers: [
    RedisService,
    RedisThrottlerStorage,
    RedisLockStore,
    RedisIdempotencyStore,
  ],
  exports: [RedisService, RedisThrottlerStorage],
})
export class RedisModule {}
