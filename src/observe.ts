import { createObserveModule } from '@nestjs/observe';

/**
 * NestJS Observe: production traces, errors, logs and metrics. The module is
 * registered first in AppModule; `ObserveInstrument` is passed to
 * `NestFactory` in main.ts and worker.ts. It records and sends nothing until
 * OBSERVE_APP_KEY and OBSERVE_APP_SECRET are set (`npx @nestjs/observe link`).
 */
export const { ObserveModule, ObserveInstrument } = createObserveModule();
