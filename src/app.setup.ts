import { raw } from 'express';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { z } from 'zod';
import { RequestContext } from './common/context/request-context.js';
import { normalizeOpenApi } from './common/openapi/normalize-openapi.js';
import { publishRuntimeCatalogs } from './common/openapi/runtime-catalogs.js';
import type { Env } from './config/env.schema.js';
import { RedisIoAdapter } from './infrastructure/realtime/redis-io.adapter.js';
import { DocumentKindRegistry } from './modules/documents/document-kind.js';
import { LookupRegistry } from './modules/lookups/lookup.registry.js';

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
    // Built on first request, once modules have registered their lookup
    // and document kinds (they do so on start-up, after this runs).
    let document: ReturnType<typeof createOpenApiDocument> | undefined;
    SwaggerModule.setup(
      SWAGGER_PATH,
      app,
      () => (document ??= createOpenApiDocument(app)),
      {
        jsonDocumentUrl: OPENAPI_JSON_PATH,
        yamlDocumentUrl: OPENAPI_YAML_PATH,
        swaggerOptions: {
          // The UI renders only what is on screen, so the browser's find
          // can't reach most endpoints: the filter box (by section name)
          // and A-Z sections are how to find one.
          filter: true,
          tagsSorter: 'alpha',
        },
      },
    );
  }
}

/**
 * The OpenAPI document of every route. Served at /api/docs and
 * /api/openapi.json, and written by `npm run openapi:export` for the
 * frontend's generated API types. Call after the global prefix is set, and
 * after the app is initialised, so the lookup and document kinds are known.
 */
export function createOpenApiDocument(app: NestExpressApplication) {
  const lookups = app.get(LookupRegistry, { strict: false });
  const documents = app.get(DocumentKindRegistry, { strict: false });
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
    {
      extraModels: [
        ...new Set(lookups.all().flatMap((k) => (k.item ? [k.item] : []))),
      ],
    },
  );
  publishRuntimeCatalogs(
    document,
    {
      lookupKinds: lookups
        .all()
        .map((k) => ({ kind: k.kind, item: k.item?.name })),
      documentKinds: documents.all().map((k) => ({
        kind: k.kind,
        params: z.toJSONSchema(k.params, {
          io: 'input',
          unrepresentable: 'any',
        }) as Record<string, unknown>,
      })),
    },
    API_PREFIX,
  );
  return normalizeOpenApi(document);
}
