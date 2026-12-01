import { Injectable } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import {
  MAIL_QUEUE,
  MAIL_SEND_JOB,
  type MailJobData,
  type RenderedMail,
} from './mail.constants.js';

export interface SendMailOptions {
  /**
   * The message contains a secret (OTP, reset link): its job is removed from
   * Redis as soon as it is delivered, and an hour after it finally fails.
   */
  sensitive?: boolean;
}

const DAY_SECONDS = 24 * 3_600;

/**
 * Enqueues outgoing email. Delivery happens in `MailProcessor`, off the
 * request path, with retries.
 *
 * This service knows nothing about individual emails: each feature owns its
 * templates (e.g. `modules/auth/mail/`) and passes the rendered result here.
 * Escape user input in templates with `escapeHtml()`.
 */
@Injectable()
export class MailService {
  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
  ) {}

  async send(
    to: string,
    mail: RenderedMail,
    { sensitive = false }: SendMailOptions = {},
  ): Promise<void> {
    await this.queue.add(
      MAIL_SEND_JOB,
      { to, mail },
      {
        attempts: 5,
        backoff: { type: 'exponential', delay: 5_000 },
        removeOnComplete: sensitive ? true : { age: DAY_SECONDS },
        removeOnFail: { age: sensitive ? 3_600 : 7 * DAY_SECONDS },
      },
    );
  }
}
