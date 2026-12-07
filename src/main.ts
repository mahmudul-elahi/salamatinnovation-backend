import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp, OPENAPI_JSON_PATH, SWAGGER_PATH } from './app.setup.js';
import type { Env } from './config/env.schema.js';
import { ObserveInstrument } from './observe.js';

async function bootstrap() {
  if (process.env.APP_ROLE === 'worker') {
    throw new Error('APP_ROLE=worker is for `node dist/worker`, not the API.');
  }
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    instrument: ObserveInstrument,
  });
  configureApp(app);

  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  // Tells PM2 (`wait_ready` in ecosystem.config.cjs) that the port is bound.
  process.send?.('ready');

  const logger = new Logger('Bootstrap');
  logger.log(
    `[SERVER] Application running on port ${port} (APP_ROLE=${config.get('APP_ROLE', { infer: true })})`,
  );
  if (
    config.get('SWAGGER_ENABLED', { infer: true }) ??
    config.get('NODE_ENV', { infer: true }) !== 'production'
  ) {
    logger.log(
      `[SWAGGER] API documentation available at http://localhost:${port}/${SWAGGER_PATH}`,
    );
    logger.log(
      `[SWAGGER] OpenAPI document available at http://localhost:${port}/${OPENAPI_JSON_PATH}`,
    );
  }
}

await bootstrap();
