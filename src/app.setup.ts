import { raw } from 'express';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { RequestContext } from './common/context/request-context.js';
import { normalizeOpenApi } from './common/openapi/normalize-openapi.js';
import type { Env } from './config/env.schema.js';
import { RedisIoAdapter } from './infrastructure/realtime/redis-io.adapter.js';

export const API_PREFIX = 'api';
export const SWAGGER_PATH = 'api/docs';
/** The raw OpenAPI document, e.g. for API clients and code generators. */
export const OPENAPI_JSON_PATH = 'api/openapi.json';
export const OPENAPI_YAML_PATH = 'api/openapi.yaml';

/**
 * Applies the HTTP-level configuration shared by `main.ts` and the e2e tests,
 * so tests exercise the same pipeline as production.
 */
export function configureApp(app: NestExpressApplication): void {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const isProduction = config.get('NODE_ENV', { infer: true }) === 'production';

  app.setGlobalPrefix(API_PREFIX);

  if (config.get('TRUST_PROXY', { infer: true })) {
    // Needed behind a reverse proxy so rate limiting sees real client IPs.
    app.set('trust proxy', 1);
  }

  // Opens the per-request context (actor, IP) that the audit log reads.
  app.use(RequestContext.middleware);

  app.use(helmet());

  // Meta signs the exact bytes it sends: the chat webhook reads the raw body.
  app.use('/api/webhooks/meta', raw({ type: () => true, limit: '5mb' }));
  // Hero campaign content is up to 1 MB of JSON (the default limit is 100 KB).
  app.useBodyParser('json', { limit: '2mb' });

  app.enableCors({
    origin: config.get('CORS_ORIGINS', { infer: true }),
    credentials: true,
    // Retry-After: when to retry an Idempotency-Key still in use (409).
    // Content-Disposition: the file name of a download.
    exposedHeaders: ['Retry-After', 'Content-Disposition'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  // The realtime socket (/api/realtime), shared across instances via Redis.
  app.useWebSocketAdapter(new RedisIoAdapter(app));

  // Lets Prisma, Redis and BullMQ close cleanly on SIGTERM/SIGINT.
  app.enableShutdownHooks();

  if (config.get('SWAGGER_ENABLED', { infer: true }) ?? !isProduction) {
    const document = createOpenApiDocument(app);
    SwaggerModule.setup(SWAGGER_PATH, app, document, {
      jsonDocumentUrl: OPENAPI_JSON_PATH,
      yamlDocumentUrl: OPENAPI_YAML_PATH,
    });
  }
}

/**
 * The OpenAPI document of every route. Served at /api/docs and
 * /api/openapi.json, and written by `npm run openapi:export` for the
 * frontend's generated API types. Call after the global prefix is set.
 */
export function createOpenApiDocument(app: NestExpressApplication) {
  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('Salamat Innovation POS & ERP API')
      .setDescription(
        'REST API for the Point of Sale & ERP backend. Successful responses are wrapped as { success, statusCode, data, timestamp }. Branch-scoped endpoints read the branch to work in from the X-Branch-Id header; users assigned to exactly one branch get it by default. Endpoints marked idempotent accept an Idempotency-Key header: a retry with the same key gets the first result instead of repeating the action.',
      )
      .setVersion('1.0')
      .addBearerAuth()
      .build(),
  );
  return normalizeOpenApi(document);
}
