import { Injectable, Logger } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NotificationsService } from './notifications.service.js';

/** Deletes notifications older than 90 days, every night. */
@Injectable()
export class NotificationsCleanupJob {
  private readonly logger = new Logger(NotificationsCleanupJob.name);

  constructor(private readonly notifications: NotificationsService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'notifications-cleanup' })
  @OnOneInstance({ key: 'notifications:cleanup' })
  async run(): Promise<void> {
    const deleted = await this.notifications.cleanUp();
    if (deleted) {
      this.logger.log(`[JOB] Deleted ${deleted} old notification(s).`);
    }
  }
}
