import { Global, Module } from '@nestjs/common';
import { CoreLookups } from './core.lookups.js';
import { LookupRegistry } from './lookup.registry.js';
import { LookupsController } from './lookups.controller.js';

/**
 * `GET /lookups/:kind`: lists for select boxes. Global, so each module can
 * register its own kinds with LookupRegistry (in `onModuleInit`).
 */
@Global()
@Module({
  controllers: [LookupsController],
  providers: [LookupRegistry, CoreLookups],
  exports: [LookupRegistry],
})
export class LookupsModule {}
