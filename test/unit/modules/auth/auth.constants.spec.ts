import { refreshSessionOf } from '../../../../src/modules/auth/auth.constants.js';

const token = (payload: unknown) =>
  `x.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.y`;

describe('refreshSessionOf', () => {
  it('names the login session of a refresh token', () => {
    const sid = '3f0e9a34-6c1b-4a55-9a53-0c3f6b1f2a11';
    expect(refreshSessionOf(token({ sid }))).toBe(`session:${sid}`);
  });

  it.each([
    undefined,
    42,
    '',
    'nonsense',
    'a.b.c',
    token(null),
    token({}),
    token({ sid: 'not-a-uuid' }),
  ])('is null for %j, so the address is counted instead', (value) => {
    expect(refreshSessionOf(value)).toBeNull();
  });
});
