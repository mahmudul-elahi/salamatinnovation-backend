import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MAIL_QUEUE } from './mail.constants.js';
import { MailService } from './mail.service.js';
import { MailTransportService } from './mail-transport.service.js';

/**
 * Queues mail (MailService). Sending happens in MailWorkerModule, which runs
 * only where workers do (see WorkersModule); MailTransportService is shared
 * so the API can report where mail goes and send a test mail at once.
 */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailService, MailTransportService],
  exports: [MailService, MailTransportService],
})
export class MailModule {}
