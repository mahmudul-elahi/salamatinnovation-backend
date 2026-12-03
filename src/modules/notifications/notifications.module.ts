import { Global, Module } from '@nestjs/common';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { NOTIFICATION_EMAIL } from './notification-email.js';
import { NotificationsCleanupJob } from './notifications-cleanup.job.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsListeners } from './notifications.listeners.js';
import { NotificationsService } from './notifications.service.js';

/** In-app notifications; NotificationsService for every module. */
@Global()
@Module({
  imports: [EmailTemplatesModule.forFeature([NOTIFICATION_EMAIL])],
  controllers: [NotificationsController],
  providers: [
    NotificationsService,
    NotificationsListeners,
    NotificationsCleanupJob,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
