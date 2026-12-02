import { Global, Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MAIL_QUEUE } from './mail.constants.js';
import { MailService } from './mail.service.js';

/**
 * Queues mail (MailService). Sending happens in MailWorkerModule, which runs
 * only where workers do (see WorkersModule).
 */
@Global()
@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
