import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectQueue } from '@nestjs/bullmq';
import type { Queue } from 'bullmq';
import type { Env } from '../../config/env.schema.js';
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
  private readonly configured: boolean;

  constructor(
    @InjectQueue(MAIL_QUEUE) private readonly queue: Queue<MailJobData>,
    config: ConfigService<Env, true>,
  ) {
    // Outside production, mail without SMTP is printed to the console.
    this.configured =
      Boolean(config.get('SMTP_HOST', { infer: true })) ||
      config.get('NODE_ENV', { infer: true }) !== 'production';
  }

  /**
   * Whether mail can be delivered. Flows whose whole point is an email
   * (forgot password) check it first and say so, instead of queueing mail
   * that will never arrive. Step 07 adds SMTP settings in the database.
   */
  isConfigured(): boolean {
    return this.configured;
  }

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
