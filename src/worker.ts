import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ObserveInstrument } from './observe.js';

/**
 * Background worker: BullMQ processors and scheduled jobs, without the HTTP
 * server. Run it beside API instances started with APP_ROLE=api, as many
 * copies as the queues need. Scheduled jobs use @OnOneInstance(), so only
 * one copy runs each.
 */
async function bootstrap() {
  // Set before the app module loads, so configuration and the conditional
  // WorkersModule both see it (an APP_ROLE in .env does not override it).
  process.env.APP_ROLE = 'worker';
  const { AppModule } = await import('./app.module.js');

  const app = await NestFactory.createApplicationContext(AppModule, {
    instrument: ObserveInstrument,
  });
  // Finish running jobs and close queues on SIGTERM (deploys, scale-in).
  app.enableShutdownHooks();
  new Logger('Bootstrap').log(
    '[WORKER] Queue workers and scheduled jobs running',
  );
}

await bootstrap();
