import { Injectable } from '@nestjs/common';
import https from 'node:https';
import {
  checkUrl,
  FetchRefusedError,
  guardedLookup,
} from '../product-content/scraping/safe-fetch.js';

/** Most of the receiver's answer kept on the delivery. */
const KEEP_BYTES = 1000;
const TIMEOUT_MS = 10_000;

export interface WebhookResponse {
  status: number;
  body: string;
  durationMs: number;
}

/**
 * POSTs one webhook. HTTPS only; the address is checked when connecting, so
 * no URL or DNS answer can reach the private network. Redirects are not
 * followed: a 3xx counts as a failure. Throws when no answer came back.
 * Tests replace this provider.
 */
@Injectable()
export class WebhookSender {
  async post(
    url: string,
    body: string,
    headers: Record<string, string>,
  ): Promise<WebhookResponse> {
    const target = checkUrl(url);
    if (target.protocol !== 'https:') {
      throw new FetchRefusedError('Webhook addresses must use https.');
    }
    const started = Date.now();
    return new Promise((resolve, reject) => {
      const req = https.request(
        target,
        {
          method: 'POST',
          lookup: guardedLookup,
          signal: AbortSignal.timeout(TIMEOUT_MS),
          headers: {
            ...headers,
            'content-type': 'application/json',
            'content-length': Buffer.byteLength(body),
            'user-agent': 'Salamat-Webhooks/1.0',
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on('data', (chunk: Buffer) => {
            if (size < KEEP_BYTES) chunks.push(chunk);
            size += chunk.length;
          });
          res.on('end', () =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString('utf8').slice(0, KEEP_BYTES),
              durationMs: Date.now() - started,
            }),
          );
          res.on('error', reject);
        },
      );
      req.on('error', (err) =>
        reject(
          err.name === 'TimeoutError' || err.name === 'AbortError'
            ? new Error(`No answer within ${TIMEOUT_MS / 1000} seconds.`)
            : err,
        ),
      );
      req.end(body);
    });
  }
}
