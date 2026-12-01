import { describe, expect, it } from 'vitest';
import { renderPasswordResetOtp } from '../../../../../src/modules/auth/mail/password-reset-otp.mail.js';

describe('renderPasswordResetOtp', () => {
  it('escapes user-controlled names in the HTML body', () => {
    const mail = renderPasswordResetOtp({
      otp: '123456',
      name: '<script>alert(1)</script>',
      expiresInMinutes: 10,
    });

    expect(mail.html).not.toContain('<script>');
    expect(mail.html).toContain('&lt;script&gt;');
    expect(mail.text).toContain('123456');
  });
});
