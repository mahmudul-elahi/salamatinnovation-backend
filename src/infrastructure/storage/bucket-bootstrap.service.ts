import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDisk, type StorageDisk } from '@nestjs/storage';
import * as Minio from 'minio';
import type { Env } from '../../config/env.schema.js';
import { FILES_DISK } from './storage.constants.js';

/**
 * Creates the bucket on start-up when it does not exist (fresh development
 * and CI containers; `@nestjs/storage` reads and writes objects but does
 * not manage buckets), and answers the storage health check.
 */
@Injectable()
export class BucketBootstrap implements OnModuleInit {
  private readonly logger = new Logger(BucketBootstrap.name);
  private readonly bucket: string;
  private readonly admin: Minio.Client;

  constructor(
    config: ConfigService<Env, true>,
    @InjectDisk(FILES_DISK) private readonly disk: StorageDisk,
  ) {
    this.bucket = config.get('MINIO_BUCKET_NAME', { infer: true });
    const region = config.get('MINIO_REGION', { infer: true });
    this.admin = new Minio.Client({
      endPoint: config.get('MINIO_ENDPOINT', { infer: true }),
      port: config.get('MINIO_PORT', { infer: true }),
      useSSL: config.get('MINIO_USE_SSL', { infer: true }),
      accessKey: config.get('MINIO_ACCESS_KEY', { infer: true }),
      secretKey: config.get('MINIO_SECRET_KEY', { infer: true }),
      ...(region ? { region } : {}),
    });
  }

  async onModuleInit(): Promise<void> {
    try {
      if (await this.admin.bucketExists(this.bucket)) {
        this.logger.log(`[STORAGE] Connected to bucket: ${this.bucket}`);
        return;
      }
      await this.admin.makeBucket(this.bucket);
      this.logger.log(`[STORAGE] Bucket created: ${this.bucket}`);
    } catch (err) {
      this.logger.warn(
        `[STORAGE] Could not check bucket "${this.bucket}" on start-up: ${(err as Error).message}. Files work once storage is reachable.`,
      );
    }
  }

  /** Whether the bucket answers. */
  async ping(): Promise<boolean> {
    try {
      await this.disk.list({ limit: 1 });
      return true;
    } catch {
      return false;
    }
  }
}
