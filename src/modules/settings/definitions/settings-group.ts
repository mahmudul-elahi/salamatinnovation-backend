import type { z } from 'zod';

/** An image a group holds: a logo, icon or banner, uploaded on its own. */
export interface SettingsImageSlot {
  /** Longest edge it is stored at, in pixels (smaller ones stay as they are). */
  maxEdge: number;
  /** Shown in the API docs. */
  description: string;
}

/**
 * A group of settings: its name, its keys with types and defaults (a Zod
 * object whose every field has a default), which keys are secret (stored
 * encrypted, never returned) and which hold uploaded images.
 */
export interface SettingsGroup<S extends z.ZodObject = z.ZodObject> {
  name: string;
  schema: S;
  secretKeys?: readonly string[];
  /**
   * Keys holding an image's storage key. They are set by uploading the image
   * (`PUT …/images/:key`), never by PATCH, which may only clear them (null),
   * and read as a link to the image.
   */
  images?: Readonly<Record<string, SettingsImageSlot>>;
}

export const defineSettingsGroup = <S extends z.ZodObject>(
  group: SettingsGroup<S>,
): SettingsGroup<S> => group;
