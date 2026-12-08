import type { ProductDisplayFlag } from '@prisma/client';

/** A product as lists show it, with what search looks in. */
export interface CatalogueProduct {
  id: string;
  name: string;
  slug: string;
  headline: string | null;
  imageUrl: string | null;
  brand: { id: string; name: string; slug: string } | null;
  category: { id: string; name: string; slug: string };
  /** The variant the price is of: the cheapest one that can be ordered. */
  variantId: string;
  price: string;
  regularPrice: string;
  offerTitle: string | null;
  inStock: boolean;
  isPreorder: boolean;
  displayFlags: ProductDisplayFlag[];
  isRefurbished: boolean;
  rating: number | null;
  reviewCount: number;
  createdAt: Date;
  sortNumber: number | null;
  /** Code, SKUs, brand, category and tags. */
  words: string;
}

export type CatalogueSort = 'price_asc' | 'price_desc' | 'newest';

export interface CatalogueFilter {
  /** A category and everything under it. */
  categoryIds?: ReadonlySet<string>;
  brands?: readonly string[];
  search?: string;
  inStock?: boolean;
  minPrice?: number;
  maxPrice?: number;
  flag?: ProductDisplayFlag;
  /** Added after this. */
  since?: Date;
  isRefurbished?: boolean;
  sort?: CatalogueSort;
}

/**
 * The products that match, in order. `brands` are the ones to choose from:
 * of everything that matches apart from the brand.
 */
export function findProducts(
  products: readonly CatalogueProduct[],
  filter: CatalogueFilter,
): {
  items: CatalogueProduct[];
  brands: NonNullable<CatalogueProduct['brand']>[];
} {
  const query = filter.search?.trim() ? readQuery(filter.search) : null;
  const scores = new Map<string, number>();
  const matching = products.filter((p) => {
    const price = Number(p.price);
    if (
      (filter.categoryIds && !filter.categoryIds.has(p.category.id)) ||
      (filter.inStock !== undefined && available(p) !== filter.inStock) ||
      (filter.minPrice !== undefined && price < filter.minPrice) ||
      (filter.maxPrice !== undefined && price > filter.maxPrice) ||
      (filter.flag && !p.displayFlags.includes(filter.flag)) ||
      (filter.since && p.createdAt < filter.since) ||
      (filter.isRefurbished !== undefined &&
        p.isRefurbished !== filter.isRefurbished)
    ) {
      return false;
    }
    if (!query) return true;
    const score = scoreOf(p, query);
    if (score > 0) scores.set(p.id, score);
    return score > 0;
  });
  const brands = new Map(
    matching.flatMap((p) => (p.brand ? [[p.brand.id, p.brand]] : [])),
  );
  const items = filter.brands?.length
    ? matching.filter((p) => p.brand && filter.brands!.includes(p.brand.slug))
    : matching;
  return {
    items: items.sort(
      (a, b) =>
        bySort(filter.sort, a, b) ||
        (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0) ||
        Number(available(b)) - Number(available(a)) ||
        (a.sortNumber ?? Infinity) - (b.sortNumber ?? Infinity) ||
        b.createdAt.getTime() - a.createdAt.getTime() ||
        a.id.localeCompare(b.id),
    ),
    brands: [...brands.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}

const available = (p: CatalogueProduct) => p.inStock || p.isPreorder;

function bySort(
  sort: CatalogueSort | undefined,
  a: CatalogueProduct,
  b: CatalogueProduct,
): number {
  if (sort === 'newest') return b.createdAt.getTime() - a.createdAt.getTime();
  if (!sort) return 0;
  return (Number(a.price) - Number(b.price)) * (sort === 'price_asc' ? 1 : -1);
}

// -------------------------------------------------------------------- search

/** What people type apart that we write as one word (as Laravel). */
const JOINED: [RegExp, string][] = [
  [/\bi\s+phone/g, 'iphone'],
  [/\bi\s+pad/g, 'ipad'],
  [/\bair\s+pod/g, 'airpod'],
  [/\bmac\s+book/g, 'macbook'],
];

interface Query {
  words: string[];
  joined: string;
}

const wordsOf = (text: string) =>
  text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];

export function readQuery(text: string): Query {
  let clean = wordsOf(text).join(' ');
  for (const [apart, joined] of JOINED) clean = clean.replace(apart, joined);
  const words = clean.split(' ').filter(Boolean);
  return { words, joined: words.join('') };
}

/** 0: no match. Every word must be found, a typing mistake allowed. */
export function scoreOf(
  product: Pick<CatalogueProduct, 'name' | 'words'>,
  { words, joined }: Query,
): number {
  if (joined.length < 2) return 0;
  const name = wordsOf(product.name);
  const start = name.join('').indexOf(joined);
  if (start === 0) return 1000;
  // "galaxy s24" in "Samsung Galaxy S24"; not from inside a word.
  if (start > 0 && startsWord(name, start)) return 900;
  const other = wordsOf(product.words);
  let total = 0;
  for (const word of words) {
    const score = Math.max(wordScore(name, word) * 3, wordScore(other, word));
    if (score === 0) return 0;
    total += score;
  }
  return total / words.length;
}

function startsWord(words: string[], position: number): boolean {
  let at = 0;
  for (const word of words) {
    if (at === position) return true;
    at += word.length;
  }
  return false;
}

function wordScore(words: string[], wanted: string): number {
  let best = 0;
  for (const word of words) {
    if (word === wanted) return 100;
    if (word.startsWith(wanted)) best = Math.max(best, 80);
    else if (wanted.length >= 3 && word.includes(wanted)) {
      best = Math.max(best, 40);
    } else if (best < 20 && isTypo(wanted, word)) best = 20;
  }
  return best;
}

/**
 * One letter wrong in a word of 4 or more, two from 8. Model numbers must
 * be right: "s23" is not "s24".
 */
function isTypo(wanted: string, word: string): boolean {
  if (/\p{N}/u.test(wanted) || wanted.length < 4) return false;
  const allowed = wanted.length >= 8 ? 2 : 1;
  return distance(wanted, word, allowed) <= allowed;
}

/** Letters to add, drop, change or swap; stops counting past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let before: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        row[j] = Math.min(row[j], before[j - 2] + 1);
      }
    }
    if (Math.min(...row) > max) return max + 1;
    before = previous;
    previous = row;
  }
  return previous[b.length];
}
