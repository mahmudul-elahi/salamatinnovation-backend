import { describe, expect, it } from 'vitest';
import {
  checkUrl,
  FetchRefusedError,
  isBlockedAddress,
  safeFetch,
} from '../../../../../src/modules/product-content/scraping/safe-fetch.js';

const options = {
  timeoutMs: 5_000,
  maxBytes: 1024 * 1024,
  maxRedirects: 2,
  userAgent: 'test',
};

describe('isBlockedAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:10.0.0.1',
    'fd00::1',
    'fe80::1',
    '2002:7f00:1::1',
    'not an address',
  ])('blocks %s', (address) => {
    expect(isBlockedAddress(address)).toBe(true);
  });

  it.each(['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111'])(
    'allows %s',
    (address) => {
      expect(isBlockedAddress(address)).toBe(false);
    },
  );
});

describe('checkUrl', () => {
  it('accepts a public http or https page', () => {
    expect(checkUrl('https://www.gsmarena.com/a.php').hostname).toBe(
      'www.gsmarena.com',
    );
    expect(checkUrl('http://example.com:80/').port).toBe('');
  });

  it.each([
    ['not a url', /not a valid URL/],
    ['ftp://example.com/', /Only http and https/],
    ['file:///etc/passwd', /Only http and https/],
    ['https://user:pass@example.com/', /user name or password/],
    ['https://example.com:8080/', /standard ports/],
    ['http://127.0.0.1/', /private or local/],
    ['http://[::1]/', /private or local/],
    ['http://169.254.169.254/latest/meta-data/', /private or local/],
    ['http://0x7f000001/', /private or local/],
  ])('refuses %s', (url, message) => {
    expect(() => checkUrl(url)).toThrow(FetchRefusedError);
    expect(() => checkUrl(url)).toThrow(message);
  });
});

describe('safeFetch', () => {
  it('refuses a host name that resolves to this machine', async () => {
    await expect(safeFetch('http://localhost/', options)).rejects.toThrow(
      /private or local/,
    );
  });

  it('refuses a private address before connecting', async () => {
    await expect(safeFetch('http://10.255.255.1/', options)).rejects.toThrow(
      /private or local/,
    );
  });
});
