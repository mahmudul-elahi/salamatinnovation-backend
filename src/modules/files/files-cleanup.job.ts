import { Injectable, Logger } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../database/prisma.service.js';
import { FilesService } from './files.service.js';

/** Files younger than this are left alone: their record may still be saving. */
const GRACE_HOURS = 24;

/** At most this many files per run, so one run stays short. */
const BATCH = 500;

/**
 * Deletes, once a day, files nothing will ever use: direct uploads never
 * confirmed, and photos, documents, exports and public images whose record
 * is gone (replaced, deleted, or never saved): logos and banners of
 * settings, payment methods, expense, income and product categories, brands,
 * offers, tiers and EMI banks, and photos of products and used devices. Media library files are kept
 * until someone deletes them.
 */
@Injectable()
export class FilesCleanupJob {
  private readonly logger = new Logger(FilesCleanupJob.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FilesService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM, { name: 'files-cleanup' })
  @OnOneInstance({ key: 'files:cleanup' })
  async run(): Promise<void> {
    const ids = await this.unusedFileIds();
    let deleted = 0;
    // One at a time: a file a record took meanwhile is refused (409), not
    // the whole batch.
    for (const id of ids) {
      try {
        deleted += await this.files.remove([id]);
      } catch {
        // In use after all.
      }
    }
    this.logger.log(`[JOB] Deleted ${deleted} unused file(s).`);
  }

  /** Files past the grace period that nothing points at. */
  async unusedFileIds(): Promise<string[]> {
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT f."id" FROM "files" f
      WHERE f."createdAt" < now() - make_interval(hours => ${GRACE_HOURS})
        AND (
          f."status" = 'PENDING'
          OR (f."purpose" = 'EMPLOYEE_PHOTO'
              AND NOT EXISTS (SELECT 1 FROM "employees" e WHERE e."photoFileId" = f."id"))
          OR (f."purpose" = 'EMPLOYEE_DOCUMENT'
              AND NOT EXISTS (SELECT 1 FROM "employee_documents" d WHERE d."fileId" = f."id"))
          OR (f."purpose" = 'EXPORT'
              AND NOT EXISTS (SELECT 1 FROM "document_jobs" j WHERE j."fileId" = f."id"))
          OR (f."purpose" = 'PARTY_IMAGE'
              AND NOT EXISTS (SELECT 1 FROM "contacts" c
                              WHERE c."photoFileId" = f."id" OR c."logoFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "partners" p
                              WHERE p."logoFileId" = f."id" OR p."ownerPhotoFileId" = f."id"))
          OR (f."purpose" = 'PARTY_DOCUMENT'
              AND NOT EXISTS (SELECT 1 FROM "contact_documents" d WHERE d."fileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "partners" p
                              WHERE p."tradeLicenseFileId" = f."id" OR p."ownerNidFileId" = f."id"))
          OR (f."purpose" = 'MONEY_ATTACHMENT'
              AND NOT EXISTS (SELECT 1 FROM "money_entry_attachments" a WHERE a."fileId" = f."id"))
          OR (f."purpose" = 'PURCHASE_BILL'
              AND NOT EXISTS (SELECT 1 FROM "purchases" p WHERE p."billFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "purchase_returns" r WHERE r."billFileId" = f."id"))
          OR (f."purpose" = 'SERVICE_ATTACHMENT'
              AND NOT EXISTS (SELECT 1 FROM "warranty_attachments" a WHERE a."fileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "product_verifications" v WHERE v."invoiceFileId" = f."id"))
          OR (f."purpose" = 'ATTENDANCE_SELFIE'
              AND NOT EXISTS (SELECT 1 FROM "attendance_sessions" a
                              WHERE a."inSelfieFileId" = f."id" OR a."outSelfieFileId" = f."id"))
          OR (f."purpose" = 'HR_ATTACHMENT'
              AND NOT EXISTS (SELECT 1 FROM "hr_attachments" a WHERE a."fileId" = f."id"))
          OR (f."purpose" = 'PUBLIC_IMAGE'
              AND NOT EXISTS (SELECT 1 FROM "accounts" a WHERE a."logoFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "payment_methods" p WHERE p."logoFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "settings" s WHERE s."value" = to_jsonb(f."id"))
              AND NOT EXISTS (SELECT 1 FROM "categories" c
                              WHERE f."id" IN (c."logoFileId", c."secondaryLogoFileId",
                                               c."bannerFileId", c."infoBannerFileId"))
              AND NOT EXISTS (SELECT 1 FROM "brands" b
                              WHERE f."id" IN (b."logoFileId", b."secondaryLogoFileId",
                                               b."infoBannerFileId", b."shopBannerFileId"))
              AND NOT EXISTS (SELECT 1 FROM "products" p WHERE p."thumbnailFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "product_images" i WHERE i."fileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "offers" o WHERE o."bannerFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "elite_tiers" t
                              WHERE f."id" IN (t."logoFileId", t."bannerFileId"))
              AND NOT EXISTS (SELECT 1 FROM "emi_banks" b WHERE b."logoFileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "pre_owned_images" i WHERE i."fileId" = f."id")
              AND NOT EXISTS (SELECT 1 FROM "sell_request_images" i WHERE i."fileId" = f."id"))
        )
      ORDER BY f."createdAt"
      LIMIT ${BATCH}`;
    return rows.map((row) => row.id);
  }
}
