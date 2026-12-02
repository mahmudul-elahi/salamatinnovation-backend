import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { MAIL_QUEUE } from './mail.constants.js';
import { MailProcessor } from './mail.processor.js';
import { MailTransportService } from './mail-transport.service.js';

/** Sends queued mail over SMTP. Loaded only where workers run (WorkersModule). */
@Module({
  imports: [BullModule.registerQueue({ name: MAIL_QUEUE })],
  providers: [MailTransportService, MailProcessor],
})
export class MailWorkerModule {}
