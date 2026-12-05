import { NotFoundException } from '@nestjs/common';
import type { PublicImagesService } from '../../infrastructure/images/public-images.service.js';

/** One image a record can carry, by its URL key (`PUT …/images/:key`). */
export interface ImageSlot<F extends string> {
  /** The record's column holding the file ID. */
  field: F;
  /** Shown in errors and the audit log. */
  label: string;
  /** Longest edge in pixels after shrinking. */
  maxEdge: number;
}

export type ImageSlots<F extends string> = Record<string, ImageSlot<F>>;

/** The slot for a URL key, or 404. */
export function slotOf<F extends string>(
  slots: ImageSlots<F>,
  key: string,
): ImageSlot<F> {
  const slot = Object.hasOwn(slots, key) ? slots[key] : undefined;
  if (!slot) {
    throw new NotFoundException(
      `No image "${key}"; use one of: ${Object.keys(slots).join(', ')}.`,
    );
  }
  return slot;
}

/**
 * Stores the new image (or none), saves the record with its file ID, and
 * deletes the previous file once the record no longer points at it. If the
 * save fails, the new file is deleted instead.
 */
export async function replaceImage<T>(
  images: PublicImagesService,
  slot: ImageSlot<string>,
  buffer: Buffer | null,
  previousFileId: string | null,
  save: (fileId: string | null) => Promise<T>,
): Promise<T> {
  const fileId = buffer
    ? await images.store(buffer, slot.maxEdge, slot.label)
    : null;
  let result: T;
  try {
    result = await save(fileId);
  } catch (err) {
    await images.delete(fileId);
    throw err;
  }
  await images.delete(previousFileId);
  return result;
}

/** How an image change reads in the audit log. */
export function imageChange(
  label: string,
  previous: string | null,
  next: string | null,
) {
  return {
    before: { [label]: previous ? 'set' : null },
    after: { [label]: next ? (previous ? 'replaced' : 'set') : null },
  };
}
