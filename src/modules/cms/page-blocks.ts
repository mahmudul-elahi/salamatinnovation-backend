import { BadRequestException } from '@nestjs/common';
import { LINK } from './dto/fields.js';

/** Blocks that hold other blocks (Laravel's page builder). */
export const CONTAINER_BLOCK_TYPES = [
  'section',
  'tabs',
  'tab',
  'row',
  'column',
  'timeline',
  'timeline_item',
  'cards',
  'card',
];
const CONTAINERS = new Set(CONTAINER_BLOCK_TYPES);
export const BLOCK_TYPES = [
  ...CONTAINER_BLOCK_TYPES,
  'heading',
  'paragraph',
  'image',
  'button',
  'profile_card',
  'feature_item',
  'divider',
];

const MAX_DEPTH = 12;
const MAX_BLOCKS = 1000;
const MAX_LENGTH = 1_000_000;

export interface PageBlock {
  id: string;
  type: string;
  props: Record<string, unknown>;
  isActive: boolean;
  children: PageBlock[];
}

/**
 * The tree as it is saved, or a 400 saying which block is wrong. Links may
 * not run scripts.
 */
export function readBlocks(input: unknown): PageBlock[] {
  let count = 0;
  const read = (list: unknown, path: string, depth: number): PageBlock[] => {
    if (!Array.isArray(list)) fail(path, 'must be a list');
    if (depth > MAX_DEPTH) fail(path, `is more than ${MAX_DEPTH} levels deep`);
    return (list as unknown[]).map((item, i) => {
      const at = `${path}[${i}]`;
      if (!isObject(item)) fail(at, 'must be a block');
      const { id, type, props = {}, isActive = true, children = [] } = item;
      if (++count > MAX_BLOCKS) fail(path, `has over ${MAX_BLOCKS} blocks`);
      if (typeof type !== 'string' || !BLOCK_TYPES.includes(type)) {
        fail(at, `has no known type (${BLOCK_TYPES.join(', ')})`);
      }
      if (!isObject(props)) fail(at, 'has props that are no object');
      checkLinks(props, at);
      const inside = read(children, `${at}.children`, depth + 1);
      if (inside.length > 0 && !CONTAINERS.has(type)) {
        fail(at, `is a ${type}, which holds no other blocks`);
      }
      return {
        id: typeof id === 'string' && id ? id.slice(0, 100) : `${at}`,
        type,
        props,
        isActive: isActive !== false,
        children: inside,
      };
    });
  };
  const blocks = read(input, 'blocks', 1);
  if (JSON.stringify(blocks).length > MAX_LENGTH)
    fail('blocks', 'is too large');
  return blocks;
}

/** Without what is switched off. */
export const shownBlocks = (blocks: PageBlock[]): PageBlock[] =>
  blocks
    .filter((block) => block.isActive)
    .map((block) => ({ ...block, children: shownBlocks(block.children) }));

function checkLinks(props: Record<string, unknown>, at: string): void {
  for (const [key, value] of Object.entries(props)) {
    if (isObject(value)) {
      checkLinks(value, at);
    } else if (Array.isArray(value)) {
      checkLinks(Object.fromEntries(value.entries()), at);
    } else if (
      /(?:url|href|src|link)$/i.test(key) &&
      value !== null &&
      value !== '' &&
      !(typeof value === 'string' && LINK.test(value.trim()))
    ) {
      fail(at, `${key} must be a path or a web address`);
    }
  }
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function fail(at: string, problem: string): never {
  throw new BadRequestException(`${at} ${problem}.`);
}
