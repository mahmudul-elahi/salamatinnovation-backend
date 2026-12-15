import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Writes the OpenAPI document to a file without starting the server:
 * `npm run build && npm run openapi:export [-- out.json]` (default
 * `openapi.json`). CI publishes it as an artifact; the frontend generates its
 * API types from it. Needs the same settings as the API (.env), because
 * modules are built, but no requests are served.
 */
async function exportOpenApi() {
  // No queue workers in this short-lived process.
  process.env.APP_ROLE = 'api';
  const [{ AppModule }, { API_PREFIX, createOpenApiDocument }] =
    await Promise.all([import('./app.module.js'), import('./app.setup.js')]);

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    logger: ['error', 'warn'],
  });
  app.setGlobalPrefix(API_PREFIX);
  // Runs onModuleInit, where modules register their lookup and document kinds.
  await app.init();
  const document = createOpenApiDocument(app);
  const out = resolve(process.argv[2] ?? 'openapi.json');
  await writeFile(out, `${JSON.stringify(document, null, 2)}\n`);
  await app.close();
  console.log(
    `[OPENAPI] ${Object.keys(document.paths).length} paths written to ${out}`,
  );
}

await exportOpenApi();
