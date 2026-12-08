import { Module } from '@nestjs/common';
import { CouriersModule } from './couriers.module.js';
import { CouriersProcessor } from './couriers.processor.js';

/** Handles courier messages and the Pathao sync. Loaded by WorkersModule. */
@Module({ imports: [CouriersModule], providers: [CouriersProcessor] })
export class CouriersWorkerModule {}
