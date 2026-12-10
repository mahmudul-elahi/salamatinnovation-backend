import type { ConfigService } from '@nestjs/config';
import { EventEmitter2 } from '@nestjs/event-emitter';
import type { PrismaClient } from '@prisma/client';
import { S3Disk } from '@nestjs/storage';
import type { Queue } from 'bullmq';
import { validateEnv, type Env } from '../../../src/config/env.schema.js';
import type { PrismaService } from '../../../src/database/prisma.service.js';
import { SecretBox } from '../../../src/infrastructure/crypto/secret-box.js';
import { PublicImagesService } from '../../../src/infrastructure/images/public-images.service.js';
import { MalwareScanner } from '../../../src/infrastructure/scanner/malware-scanner.service.js';
import { storageEndpoint } from '../../../src/infrastructure/storage/app-storage.module.js';
import { PartyFilesService } from '../../../src/modules/contacts/party-files.service.js';
import { FilesService } from '../../../src/modules/files/files.service.js';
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

/**
 * The file store as the app has it (same bucket, checks, scan and image
 * copies), for the media step. Needs the app's full environment (MINIO_*,
 * and CLAMAV_HOST when files are to be scanned).
 */
export function fileServices(prisma: PrismaClient) {
  const env = validateEnv(process.env);
  const config = {
    get: (key: keyof Env) => env[key],
  } as unknown as ConfigService<Env, true>;
  const disk = (endpoint: string) =>
    new S3Disk({
      bucket: env.MINIO_BUCKET_NAME,
      endpoint,
      region: env.MINIO_REGION ?? 'us-east-1',
      forcePathStyle: true,
      credentials: {
        accessKeyId: env.MINIO_ACCESS_KEY,
        secretAccessKey: env.MINIO_SECRET_KEY,
      },
      timeout: '60s',
    });
  const files_ = disk(storageEndpoint(config));
  const signer = env.MINIO_PUBLIC_URL ? disk(env.MINIO_PUBLIC_URL) : files_;
  // A file waiting for a scanner that is down is scanned by the app's worker
  // later; the import only needs to leave it SCANNING.
  const queue = { add: async () => undefined } as unknown as Queue;
  const files = new FilesService(
    prisma as unknown as PrismaService,
    files_,
    signer,
    new MalwareScanner(config),
    queue,
    config,
  );
  return {
    files,
    images: new PublicImagesService(files),
    party: new PartyFilesService(files),
  };
}
