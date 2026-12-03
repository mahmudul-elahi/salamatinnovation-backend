import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { Matches } from 'class-validator';
import {
  type CountryCode,
  parsePhoneNumberFromString,
} from 'libphonenumber-js/max';

/** E.164: "+" and 7 to 15 digits. */
export const E164 = /^\+[1-9]\d{6,14}$/;

/**
 * A phone number in E.164 ("+8801712345678"), or null if it is not one.
 * Accepts what people type: "01712-345678", "+880 1712 345678",
 * "8801712345678", "008801712345678". Numbers without a country code are
 * read as Bangladeshi.
 */
export function normalizePhone(
  raw: string | null | undefined,
  defaultCountry: CountryCode = 'BD',
): string | null {
  if (!raw) return null;
  let text = raw.trim().replace(/[\s().-]/g, '');
  if (text.startsWith('00')) text = `+${text.slice(2)}`;
  // "8801712345678": the country code without its plus.
  else if (/^880\d{10}$/.test(text)) text = `+${text}`;
  if (!/^\+?\d{4,17}$/.test(text)) return null;
  const parsed = parsePhoneNumberFromString(text, defaultCountry);
  return parsed?.isValid() ? parsed.number : null;
}

/**
 * The property is a phone number: normalised to E.164 before validation,
 * refused if it is not a valid number.
 */
export function IsPhone(): PropertyDecorator {
  return applyDecorators(
    Transform(({ value }: { value: unknown }) =>
      typeof value === 'string' ? (normalizePhone(value) ?? value) : value,
    ),
    Matches(E164, {
      message: '$property must be a valid phone number, e.g. 01712345678',
    }),
  );
}
