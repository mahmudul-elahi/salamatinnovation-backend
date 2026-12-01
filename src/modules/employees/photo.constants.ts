import type { ImageFormat } from '../../infrastructure/images/image-processor.js';

/** Formats accepted for employee photos (decoded, not trusted by name). */
export const PHOTO_FORMATS: readonly ImageFormat[] = ['jpeg', 'png', 'webp'];

/**
 * Upload limit. Photos are shrunk before they are stored, so this only
 * needs to admit a phone camera's original file.
 */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

/** Stored sizes (square WebP): the profile photo and the list thumbnail. */
export const PHOTO_SIZE = 512;
export const PHOTO_THUMB_SIZE = 128;
