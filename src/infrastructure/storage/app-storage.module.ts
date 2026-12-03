import { Global, Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Disk, StorageModule } from '@nestjs/storage';
import type { Env } from '../../config/env.schema.js';
import { BucketBootstrap } from './bucket-bootstrap.service.js';
import { FILES_DISK, SIGNING_DISK } from './storage.constants.js';

/** http(s)://host:port of the MINIO_* settings. */
export function storageEndpoint(config: ConfigService<Env, true>): string {
  const ssl = config.get('MINIO_USE_SSL', { infer: true });
  const host = config.get('MINIO_ENDPOINT', { infer: true });
  const port = config.get('MINIO_PORT', { infer: true });
  return `${ssl ? 'https' : 'http'}://${host}:${port}`;
}

function disk(config: ConfigService<Env, true>, endpoint: string): S3Disk {
  return new S3Disk({
    bucket: config.get('MINIO_BUCKET_NAME', { infer: true }),
    endpoint,
    // MinIO ignores the region but signatures include it.
    region: config.get('MINIO_REGION', { infer: true }) ?? 'us-east-1',
    forcePathStyle: true,
    credentials: {
      accessKeyId: config.get('MINIO_ACCESS_KEY', { infer: true }),
      secretAccessKey: config.get('MINIO_SECRET_KEY', { infer: true }),
    },
    timeout: '60s',
  });
}

/**
 * Object storage (MinIO or any S3) through `@nestjs/storage`. Inject the
 * bucket with `@InjectDisk(FILES_DISK)`; files are reached through
 * `FilesService` (modules/files), which keeps a database row per file.
 */
@Global()
@Module({
  imports: [
    StorageModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => {
        const internal = storageEndpoint(config);
        const files = disk(config, internal);
        const publicUrl = config.get('MINIO_PUBLIC_URL', { infer: true });
        return {
          default: FILES_DISK,
          disks: {
            [FILES_DISK]: files,
            [SIGNING_DISK]: publicUrl ? disk(config, publicUrl) : files,
          },
        };
      },
    }),
  ],
  providers: [BucketBootstrap],
  exports: [BucketBootstrap],
})
export class AppStorageModule {}
