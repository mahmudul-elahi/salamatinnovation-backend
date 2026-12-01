import { Injectable, Logger } from '@nestjs/common';
import { OnOneInstance } from '@nestjs/locks';
import { Cron, CronExpression } from '@nestjs/schedule';
import { SessionService } from '../services/session.service.js';

/** Deletes login history past its retention period, once a day. */
@Injectable()
export class SessionCleanupJob {
  private readonly logger = new Logger(SessionCleanupJob.name);

  constructor(private readonly sessions: SessionService) {}

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'sessions-cleanup' })
  @OnOneInstance({ key: 'sessions:cleanup' })
  async run(): Promise<void> {
    const deleted = await this.sessions.pruneEnded();
    this.logger.log(
      `[JOB] Deleted ${deleted} ended session(s) past retention.`,
    );
  }
}
