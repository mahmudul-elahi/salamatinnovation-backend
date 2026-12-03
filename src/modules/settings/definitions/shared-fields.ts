import { z } from 'zod';

/** Optional text: trimmed, and blank reads as null (not set). */
export const optionalText = (max: number) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() || null : value),
    z.string().max(max).nullable(),
  );

export const optionalEmail = z.preprocess(
  (value) => (typeof value === 'string' ? value.trim() || null : value),
  z.email().max(190).nullable(),
);

export const optionalUrl = (max = 190) =>
  z.preprocess(
    (value) => (typeof value === 'string' ? value.trim() || null : value),
    z
      .url({ protocol: /^https?$/, message: 'Must be an http(s) link' })
      .max(max)
      .nullable(),
  );

/** "#2b8768" */
export const hexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, 'Must be a colour like #2b8768')
  .transform((value) => value.toLowerCase());

/** A storage key of an uploaded image; see SettingsGroup.images. */
export const imageKey = z.string().nullable();

/** An IANA time zone such as "Asia/Dhaka". */
export const timeZone = z.string().refine((value) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'Must be an IANA time zone such as Asia/Dhaka');
