import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { ScrapeResultDto } from '../dto/product-spec.dto.js';
import {
  type FetchedPage,
  FetchRefusedError,
  safeFetch,
} from './safe-fetch.js';
import { parseSpecs } from './spec-parser.js';

/** Fetches pages for the scraper; replaced in tests. */
@Injectable()
export class PageFetcher {
  fetch(url: string): Promise<FetchedPage> {
    return safeFetch(url, {
      timeoutMs: 15_000,
      maxBytes: 5 * 1024 * 1024,
      maxRedirects: 5,
      userAgent:
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko)',
    });
  }
}

/**
 * Reads a specification table from a product page (Laravel scrape-specs).
 * Runs in the request: the page is read once, with a 15 s limit, and the
 * user sees the preview right away.
 */
@Injectable()
export class SpecScraperService {
  constructor(private readonly fetcher: PageFetcher) {}

  async scrape(url: string): Promise<ScrapeResultDto> {
    let page: FetchedPage;
    try {
      page = await this.fetcher.fetch(url);
    } catch (err) {
      if (err instanceof FetchRefusedError) {
        throw new UnprocessableEntityException(err.message);
      }
      throw err;
    }
    const specs = parseSpecs(page.body, page.charset);
    if (specs.length === 0) {
      throw new UnprocessableEntityException(
        'No specification data found on this page.',
      );
    }
    return { url: page.url, specs };
  }
}
