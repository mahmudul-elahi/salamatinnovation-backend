import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RequestContext } from '../../../common/context/request-context.js';
import type { Env } from '../../../config/env.schema.js';
import { MailService } from '../../../infrastructure/mail/mail.service.js';
import {
  renderSecurityNotice,
  type SecurityNoticeKind,
} from '../mail/security-notice.mail.js';
import { describeDevice } from '../utils/device-name.js';

/**
 * Emails a person when their sign-in security changes (password, two-step
 * sign-in), with when, from which device and IP, so they notice a change
 * they did not make.
 */
@Injectable()
export class SecurityNoticeService {
  private readonly appTimezone: string;

  constructor(
    private readonly mail: MailService,
    config: ConfigService<Env, true>,
  ) {
    this.appTimezone = config.get('APP_TIMEZONE', { infer: true });
  }

  async send(
    user: { email: string; name: string; timezone?: string | null },
    kind: SecurityNoticeKind,
  ): Promise<void> {
    const context = RequestContext.current();
    const timeZone = user.timezone ?? this.appTimezone;
    const when = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date());
    await this.mail.send(
      user.email,
      renderSecurityNotice({
        kind,
        name: user.name,
        when: `${when} (${timeZone})`,
        device: context?.userAgent ? describeDevice(context.userAgent) : null,
        ipAddress: context?.ipAddress ?? null,
      }),
    );
  }
}
