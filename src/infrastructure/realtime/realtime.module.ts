import { Global, Module } from '@nestjs/common';
import { RealtimeService } from './realtime.service.js';

/** RealtimeService for every module, in the API and the worker. */
@Global()
@Module({
  providers: [RealtimeService],
  exports: [RealtimeService],
})
export class RealtimeModule {}
