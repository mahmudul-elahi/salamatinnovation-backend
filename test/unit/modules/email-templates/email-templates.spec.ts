import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_INVITE_EMAIL } from '../../../../src/modules/accounts/mail/account-invite.mail.js';
import { PASSWORD_RESET_OTP_EMAIL } from '../../../../src/modules/auth/mail/password-reset-otp.mail.js';
import { SECURITY_NOTICE_EMAILS } from '../../../../src/modules/auth/mail/security-notice.mail.js';
import { htmlToText } from '../../../../src/modules/email-templates/email-layout.js';
import {
  checkTemplate,
  type EmailTemplateDefinition,
  fill,
  placeholdersIn,
} from '../../../../src/modules/email-templates/email-template.js';
import { NOTIFICATION_EMAIL } from '../../../../src/modules/notifications/notification-email.js';
import { emailTemplates } from '../../../helpers/email-templates.js';

const ALL_TEMPLATES: EmailTemplateDefinition[] = [
  PASSWORD_RESET_OTP_EMAIL,
  ACCOUNT_INVITE_EMAIL,
  NOTIFICATION_EMAIL,
  ...Object.values(SECURITY_NOTICE_EMAILS),
];

describe('email templates', () => {
  it.each(ALL_TEMPLATES.map((t) => [t.key, t] as const))(
    '%s: the default passes its own checks',
    (_, template) => {
      expect(checkTemplate(template, template.subject, template.body)).toEqual(
        [],
      );
    },
  );

  it('keys are unique', () => {
    const keys = ALL_TEMPLATES.map((t) => t.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  describe('checkTemplate', () => {
    const t = PASSWORD_RESET_OTP_EMAIL;

    it.each([
      [
        'an unknown placeholder',
        'Code {otp} for {nme}',
        /Unknown placeholder \{nme\}/,
      ],
      ['no required placeholder', 'Hello {name}', /must contain \{otp\}/],
      ['a script', '{otp}<script>alert(1)</script>', /scripts/],
      ['an event handler', '<img src=x onerror="x()"> {otp}', /event handler/],
      [
        'a javascript: link',
        '<a href="javascript:x()">{otp}</a>',
        /javascript:/,
      ],
      ['a form', '<form action="https://evil">{otp}</form>', /forms/],
    ])('refuses %s', (_, body, problem) => {
      expect(checkTemplate(t, 'Subject', body).join(' ')).toMatch(problem);
    });

    it('takes the common placeholders and a required one in the subject', () => {
      expect(
        checkTemplate(
          t,
          'Your code: {otp}',
          '<p>{app_name} {company_phone}</p>',
        ),
      ).toEqual([]);
    });

    it('wants a one-line subject', () => {
      expect(checkTemplate(t, 'a\nb', '{otp}')).toEqual([
        'The subject must be one line.',
      ]);
    });
  });

  it('fills known placeholders and leaves others', () => {
    expect(placeholdersIn('{a} {b_2} {a} {Not} {x-y}')).toEqual(['a', 'b_2']);
    expect(fill('{a} {b}', { a: '<1>' }, (v) => `[${v}]`)).toBe('[<1>] {b}');
  });

  it('turns the HTML body into readable text', () => {
    expect(
      htmlToText(
        '<h2>Hi &amp; welcome</h2><p>Click <a href="https://x.test/a?b=1&amp;c=2">here</a>.</p><ul><li>One</li><li>Two</li></ul><p>Bye<br>now</p>',
      ),
    ).toBe(
      'Hi & welcome\nClick here (https://x.test/a?b=1&c=2).\n\n- One\n- Two\nBye\nnow',
    );
  });

  describe('EmailTemplatesService.render', () => {
    it('escapes values in the HTML, keeps them plain in the subject and text', async () => {
      const mail = await emailTemplates().render(PASSWORD_RESET_OTP_EMAIL, {
        name: '<script>alert(1)</script>',
        otp: '123456',
        expires_minutes: 10,
      });
      expect(mail.subject).toBe(
        'Your password reset code - Salamat Innovation',
      );
      expect(mail.html).not.toContain('<script>');
      expect(mail.html).toContain('&lt;script&gt;');
      expect(mail.html).toContain('<!DOCTYPE html>');
      expect(mail.html).toContain('info@example.com');
      expect(mail.text).toContain('Hello <script>alert(1)</script>,');
      expect(mail.text).toContain('123456');
      expect(mail.text).not.toMatch(/\{\w+\}/);
    });

    it("uses the administrator's version when one is saved", async () => {
      const service = emailTemplates({
        'accounts.invite': {
          subject: 'Join {app_name}, {name}',
          body: '<p>Start here: <a href="{setup_url}">set password</a></p>',
        },
      });
      const mail = await service.render(ACCOUNT_INVITE_EMAIL, {
        name: 'Rahim',
        setup_url: 'https://pos.example.com/set-password?token=a&b',
        expires_days: 7,
      });
      expect(mail.subject).toBe('Join Salamat Innovation, Rahim');
      expect(mail.html).toContain(
        'href="https://pos.example.com/set-password?token=a&amp;b"',
      );
      expect(mail.text).toContain(
        'Start here: set password (https://pos.example.com/set-password?token=a&b)',
      );
    });

    it('never lets a value break the subject into headers', async () => {
      const mail = await emailTemplates().render(NOTIFICATION_EMAIL, {
        name: 'R',
        title: 'Hi\r\nBcc: x@evil.test',
        body: '',
        link_url: 'https://pos.example.com',
      });
      expect(mail.subject).toBe('Hi Bcc: x@evil.test');
    });

    it('refuses a preview with problems, listing them', async () => {
      const service = emailTemplates();
      service['registry'].register(PASSWORD_RESET_OTP_EMAIL);
      const error = await service
        .preview('auth.password_reset_otp', { body: '<p>{nope}</p>' })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(BadRequestException);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'INVALID_EMAIL_TEMPLATE',
        message: [
          expect.stringMatching(/Unknown placeholder \{nope\}/),
          'The email must contain {otp}.',
        ],
      });
    });
  });
});
