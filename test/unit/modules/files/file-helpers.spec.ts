import { describe, expect, it } from 'vitest';
import {
  parseReply,
  ScannerUnavailableError,
} from '../../../../src/infrastructure/scanner/malware-scanner.service.js';
import {
  describeAllowed,
  PURPOSE_RULES,
} from '../../../../src/modules/files/file-rules.js';
import {
  pickVariant,
  variantKeyOf,
  variantKeysOf,
} from '../../../../src/modules/files/files.service.js';
import {
  descendantIds,
  lockedIds,
} from '../../../../src/modules/files/media-library.service.js';

describe('image copies', () => {
  it('names a copy after the original', () => {
    expect(variantKeyOf('media/2026/12/abc.jpg', 320)).toBe(
      'media/2026/12/abc-320.webp',
    );
  });

  it('picks the smallest copy at least as wide, else the largest', () => {
    const variants = { 320: 'a', 960: 'b', 1920: 'c' };
    expect(pickVariant(variants, 100)).toBe('320');
    expect(pickVariant(variants, 321)).toBe('960');
    expect(pickVariant(variants, 5000)).toBe('1920');
    expect(pickVariant({}, 320)).toBeNull();
    expect(pickVariant(null, 320)).toBeNull();
  });

  it('reads only an object of copies', () => {
    expect(variantKeysOf({ variants: [] })).toEqual({});
    expect(variantKeysOf({ variants: { 128: 'k' } })).toEqual({ 128: 'k' });
  });
});

describe('purpose rules', () => {
  it('keeps employee files private and media public', () => {
    expect(PURPOSE_RULES.EMPLOYEE_DOCUMENT.isPublic).toBe(false);
    expect(PURPOSE_RULES.EMPLOYEE_PHOTO.isPublic).toBe(false);
    expect(PURPOSE_RULES.MEDIA.isPublic).toBe(true);
    // Only media may be uploaded straight to storage.
    expect(
      Object.entries(PURPOSE_RULES)
        .filter(([, rule]) => rule.directUpload)
        .map(([purpose]) => purpose),
    ).toEqual(['MEDIA']);
  });

  it('describes what a purpose takes', () => {
    expect(describeAllowed(PURPOSE_RULES.MEDIA)).toBe(
      'images (10 MB), PDFs (20 MB), videos (500 MB)',
    );
  });
});

describe('ClamAV replies', () => {
  it('reads clean and infected answers', () => {
    expect(parseReply('stream: OK\n')).toEqual({ clean: true });
    expect(parseReply('stream: Eicar-Signature FOUND')).toEqual({
      clean: false,
      signature: 'Eicar-Signature',
    });
  });

  it('treats anything else as the scanner being unusable', () => {
    expect(() => parseReply('INSTREAM size limit exceeded. ERROR')).toThrow(
      ScannerUnavailableError,
    );
    expect(() => parseReply('')).toThrow(ScannerUnavailableError);
  });
});

describe('folder locks', () => {
  const at = new Date();
  const folder = (id: string, parentId: string | null, isLocked = false) => ({
    id,
    name: id,
    parentId,
    isLocked,
    pinHash: null,
    createdAt: at,
    updatedAt: at,
  });
  const tree = [
    folder('root-a', null),
    folder('hr', null, true),
    folder('hr-2026', 'hr'),
    folder('hr-2026-q1', 'hr-2026'),
    folder('banners', 'root-a'),
  ];

  it('locks a locked folder and everything below it', () => {
    expect([...lockedIds(tree)].sort()).toEqual([
      'hr',
      'hr-2026',
      'hr-2026-q1',
    ]);
  });

  it('finds a folder and its descendants', () => {
    expect([...descendantIds(tree, 'hr')].sort()).toEqual([
      'hr',
      'hr-2026',
      'hr-2026-q1',
    ]);
    expect([...descendantIds(tree, 'banners')]).toEqual(['banners']);
  });

  it('survives a cycle in bad data', () => {
    const cyclic = [folder('x', 'y', true), folder('y', 'x')];
    expect([...lockedIds(cyclic)].sort()).toEqual(['x', 'y']);
  });
});
