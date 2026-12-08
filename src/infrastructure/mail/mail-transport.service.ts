import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.schema.js';
import {
  EMAIL_SETTINGS,
  hasSmtp,
  type EmailSettings,
} from '../../modules/settings/definitions/email.settings.js';
import { COMPANY_SETTINGS } from '../../modules/settings/definitions/company.settings.js';
import { SettingsService } from '../../modules/settings/settings.service.js';
import type { RenderedMail } from './mail.constants.js';

/** Where mail goes: the SMTP server in the email settings or in the environment, the log (development), or nowhere. */
export type MailRoute = 'settings' | 'environment' | 'console' | 'none';

interface SmtpConfig {
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user: string | null;
  pass: string | null;
  from: string;
}

/**
 * Low-level SMTP delivery. The mail queue worker calls it; so does the
 * "send a test mail" button, which must report failures at once. Request
 * handlers otherwise enqueue through `MailService`.
 *
 * The SMTP server comes from the email settings (Settings › Email) when
 * they name a host and sender, otherwise from SMTP_* in the environment.
 * Settings are re-read at most every 30 seconds (SettingsService cache).
 */
@Injectable()
export class MailTransportService {
  private readonly logger = new Logger(MailTransportService.name);
  private readonly env: SmtpConfig | null;
  private readonly isProduction: boolean;
  private cached: { signature: string; transporter: Transporter } | null = null;

  constructor(
    config: ConfigService<Env, true>,
    private readonly settings: SettingsService,
  ) {
    this.isProduction =
      config.get('NODE_ENV', { infer: true }) === 'production';
    const host = config.get('SMTP_HOST', { infer: true });
    const port = config.get('SMTP_PORT', { infer: true });
    this.env = host
      ? {
          host,
          port,
          secure: port === 465,
          requireTLS: false,
          user: config.get('SMTP_USER', { infer: true }) ?? null,
          pass: config.get('SMTP_PASS', { infer: true }) ?? null,
          from: config.get('SMTP_FROM', { infer: true }),
        }
      : null;
  }

  /** Where mail sent now would go. */
  async route(): Promise<MailRoute> {
    const email = await this.settings.get(EMAIL_SETTINGS);
    if (hasSmtp(email)) return 'settings';
    if (this.env) return 'environment';
    return this.isProduction ? 'none' : 'console';
  }

  /** Throws on delivery failure so the queue can retry the job. */
  async send(
    to: string,
    mail: RenderedMail,
    attachments: { filename: string; content: Buffer }[] = [],
  ): Promise<MailRoute> {
    const email = await this.settings.get(EMAIL_SETTINGS);
    const smtp = hasSmtp(email) ? await this.fromSettings(email) : this.env;
    if (!smtp) {
      if (this.isProduction) {
        throw new Error(
          'Email is not set up: fill in Settings › Email or SMTP_HOST',
        );
      }
      // Development only: no SMTP configured, so show the message locally.
      this.logger.log(
        `[MAIL] (console delivery) To: ${to} | Subject: ${mail.subject}\n${mail.text}`,
      );
      return 'console';
    }

    await this.transporter(smtp).sendMail({
      from: smtp.from,
      to,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      ...(attachments.length > 0 && { attachments }),
    });
    this.logger.log(`[MAIL] Sent "${mail.subject}" to ${to}`);
    return hasSmtp(email) ? 'settings' : 'environment';
  }

  private async fromSettings(email: EmailSettings): Promise<SmtpConfig> {
    const name =
      email.fromName ?? (await this.settings.get(COMPANY_SETTINGS)).companyName;
    return {
      host: email.smtpHost!,
      port: email.smtpPort,
      secure: email.encryption === 'ssl',
      requireTLS: email.encryption === 'tls',
      user: email.smtpUsername,
      pass: email.smtpPassword,
      from: `"${name.replace(/["\\]/g, '')}" <${email.fromEmail!}>`,
    };
  }

  /** One transporter (connection settings) until the settings change. */
  private transporter(smtp: SmtpConfig): Transporter {
    const signature = JSON.stringify(smtp);
    if (this.cached?.signature !== signature) {
      this.cached?.transporter.close();
      this.cached = {
        signature,
        transporter: nodemailer.createTransport({
          host: smtp.host,
          port: smtp.port,
          secure: smtp.secure,
          requireTLS: smtp.requireTLS,
          ...(smtp.user
            ? { auth: { user: smtp.user, pass: smtp.pass ?? '' } }
            : {}),
          connectionTimeout: 10_000,
          greetingTimeout: 10_000,
          socketTimeout: 20_000,
        }),
      };
      this.logger.log(`[MAIL] SMTP transport for ${smtp.host}:${smtp.port}`);
    }
    return this.cached.transporter;
  }
}
