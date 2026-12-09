import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import http, { type IncomingMessage } from 'node:http';
import https from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

/** Why a page could not be fetched; the message is shown to the user. */
export class FetchRefusedError extends Error {}

export interface FetchedPage {
  /** Where the page was found, after redirects. */
  url: string;
  body: Buffer;
  /** From Content-Type, when the server named one. */
  charset?: string;
}

export interface SafeFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  userAgent: string;
}

/**
 * Addresses a request from the server must never reach: this machine, the
 * private network, link-local (cloud metadata at 169.254.169.254),
 * carrier-grade NAT, multicast and reserved ranges.
 */
// Two lists: Node matches IPv4 addresses against IPv4-mapped IPv6 rules too.
const BLOCKED_V4 = new BlockList();
const BLOCKED_V6 = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED_V4.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127],
  // IPv4-mapped, IPv4-translated and 6to4 addresses can hide any IPv4 one.
  ['::ffff:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED_V6.addSubnet(network, prefix, 'ipv6');
}

/** True for an address the server must not connect to. */
export function isBlockedAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return BLOCKED_V4.check(address, 'ipv4');
  if (family === 6) return BLOCKED_V6.check(address, 'ipv6');
  return true;
}

const ALLOWED_PORTS = new Set(['', '80', '443']);

/**
 * Checks a URL before any request: http or https, the standard ports, no
 * user name or password, and not an IP address that is blocked.
 */
export function checkUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchRefusedError('This is not a valid URL.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchRefusedError('Only http and https pages can be read.');
  }
  if (url.username || url.password) {
    throw new FetchRefusedError(
      'URLs with a user name or password are not read.',
    );
  }
  if (!ALLOWED_PORTS.has(url.port)) {
    throw new FetchRefusedError(
      'Only pages on the standard ports (80, 443) can be read.',
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new FetchRefusedError('This is not a valid URL.');
  if (isIP(host) && isBlockedAddress(host)) {
    throw new FetchRefusedError(
      'Pages on private or local addresses cannot be read.',
    );
  }
  return url;
}

/**
 * Resolves the host and refuses it if any address is blocked. Used as the
 * socket's lookup, so the address checked is the address connected to
 * (no second DNS answer can slip in between).
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) {
      callback(err, '', 4);
      return;
    }
    const list = addresses as LookupAddress[];
    if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
      callback(
        new FetchRefusedError(
          'Pages on private or local addresses cannot be read.',
        ),
        '',
        4,
      );
      return;
    }
    if (options.all) {
      (callback as unknown as (e: null, a: LookupAddress[]) => void)(
        null,
        list,
      );
    } else {
      callback(null, list[0]!.address, list[0]!.family);
    }
  });
};

/**
 * GETs a web page from the server side without letting the URL reach the
 * internal network: every hop (redirects included) is checked, the
 * connection goes to the checked address, and time and size are capped.
 */
export async function safeFetch(
  raw: string,
  options: SafeFetchOptions,
): Promise<FetchedPage> {
  const signal = AbortSignal.timeout(options.timeoutMs);
  let url = checkUrl(raw);
  for (let hop = 0; ; hop++) {
    const response = await request(url, options, signal);
    const status = response.statusCode ?? 0;
    if (status >= 300 && status < 400 && response.headers.location) {
      response.resume();
      if (hop >= options.maxRedirects) {
        throw new FetchRefusedError('The page redirects too many times.');
      }
      url = checkUrl(new URL(response.headers.location, url));
      continue;
    }
    if (status < 200 || status >= 300) {
      response.resume();
      throw new FetchRefusedError(
        `Failed to fetch the URL. Status: ${status}.`,
      );
    }
    const type = response.headers['content-type'] ?? '';
    if (type && !/html|xml/i.test(type)) {
      response.resume();
      throw new FetchRefusedError('The URL is not a web page.');
    }
    const body = await readBody(response, options.maxBytes, signal);
    const charset = /charset=["']?([\w.:-]+)/i.exec(type)?.[1];
    return { url: url.toString(), body, charset };
  }
}

function request(
  url: URL,
  options: SafeFetchOptions,
  signal: AbortSignal,
): Promise<IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(
      url,
      {
        lookup: guardedLookup,
        signal,
        headers: {
          'user-agent': options.userAgent,
          accept: 'text/html,application/xhtml+xml',
          'accept-encoding': 'gzip, deflate, br',
        },
      },
      resolve,
    );
    req.on('error', (err) => reject(failure(err, signal)));
  });
}

function readBody(
  response: IncomingMessage,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Buffer> {
  const encoding = String(response.headers['content-encoding'] ?? '')
    .trim()
    .toLowerCase();
  let stream: Readable = response;
  if (encoding === 'gzip' || encoding === 'x-gzip') {
    stream = response.pipe(createGunzip());
  } else if (encoding === 'deflate') {
    stream = response.pipe(createInflate());
  } else if (encoding === 'br') {
    stream = response.pipe(createBrotliDecompress());
  }
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    const onAbort = () => fail(signal.reason);
    const fail = (err: unknown) => {
      signal.removeEventListener('abort', onAbort);
      response.destroy();
      stream.destroy();
      reject(failure(err, signal));
    };
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        fail(
          new FetchRefusedError(
            `The page is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`,
          ),
        );
        return;
      }
      chunks.push(chunk);
    });
    stream.on('end', () => {
      signal.removeEventListener('abort', onAbort);
      resolve(Buffer.concat(chunks));
    });
    stream.on('error', fail);
    response.on('error', fail);
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  });
}

/** The error as the user should read it. */
function failure(err: unknown, signal: AbortSignal): Error {
  if (err instanceof FetchRefusedError) return err;
  const cause = (err as { cause?: unknown })?.cause;
  if (cause instanceof FetchRefusedError) return cause;
  if (signal.aborted) {
    return new FetchRefusedError('The page took too long to answer.');
  }
  return new FetchRefusedError(
    `Could not read the page: ${(err as Error)?.message ?? String(err)}`,
  );
}
