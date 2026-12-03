import { Global, Module } from '@nestjs/common';
import { GeoLookups } from './geo.lookups.js';
import { GeoService } from './geo.service.js';

/** Countries, districts and areas: id checks, address lines, lookups. */
@Global()
@Module({
  providers: [GeoService, GeoLookups],
  exports: [GeoService],
})
export class GeoModule {}
