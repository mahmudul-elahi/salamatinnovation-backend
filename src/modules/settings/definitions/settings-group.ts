import type { z } from 'zod';

/**
 * A group of settings: its name, its keys with types and defaults (a Zod
 * object whose every field has a default), and which keys are secret
 * (stored encrypted, never returned).
 */
export interface SettingsGroup<S extends z.ZodObject = z.ZodObject> {
  name: string;
  schema: S;
  secretKeys?: readonly string[];
}

export const defineSettingsGroup = <S extends z.ZodObject>(
  group: SettingsGroup<S>,
): SettingsGroup<S> => group;
