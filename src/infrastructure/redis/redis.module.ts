import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service.js';
import { RedisThrottlerStorage } from './redis-throttler.storage.js';
import { RedisLockStore } from './redis-lock.store.js';

@Global()
@Module({
  // RedisLockStore registers itself with LocksModule's storage on construction.
  providers: [RedisService, RedisThrottlerStorage, RedisLockStore],
  exports: [RedisService, RedisThrottlerStorage],
})
export class RedisModule {}
