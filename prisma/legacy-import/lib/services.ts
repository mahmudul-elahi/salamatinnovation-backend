import type { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { PrismaClient } from '@prisma/client';
import type { Env } from '../../../src/config/env.schema.js';
import type { PrismaService } from '../../../src/database/prisma.service.js';
import { SecretBox } from '../../../src/infrastructure/crypto/secret-box.js';
import { AuditService } from '../../../src/modules/audit/audit.service.js';
import { SettingsService } from '../../../src/modules/settings/settings.service.js';

/**
 * The few app services the import uses, built by hand (the import runs
 * outside Nest): settings are then checked and secrets sealed exactly as
 * through the API.
 */
export function appServices(prisma: PrismaClient) {
  const config = {
    get: (key: string) => process.env[key] || undefined,
  } as unknown as ConfigService<Env, true>;
  const db = prisma as unknown as PrismaService;
  const box = new SecretBox(config);
  const audit = new AuditService(db, new EventEmitter2());
  const settings = new SettingsService(db, box, audit);
  return { box, audit, settings };
}

export type AppServices = ReturnType<typeof appServices>;
