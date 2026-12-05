import { applyDecorators } from '@nestjs/common';
import { Transform } from 'class-transformer';
import { IsString, Matches, ValidateBy } from 'class-validator';
import { Decimal } from 'decimal.js';

const AMOUNT = /^\d{1,11}(\.\d{1,2})?$/;
const PERCENT = /^\d{1,3}(\.\d{1,2})?$/;

/** Numbers become strings (no float maths); blanks become undefined. */
const toText = ({ value }: { value: unknown }) => {
  if (typeof value === 'number') return String(value);
  if (typeof value === 'string') {
    const text = value.trim();
    return text === '' ? undefined : text;
  }
  return value;
};

/**
 * A non-negative amount with up to 2 decimals, sent as a string ("3999.00")
 * or a number. Combine with `@IsOptional()` or `@IsOptionalNotNull()`.
 */
export const IsMoney = () =>
  applyDecorators(
    Transform(toText),
    IsString(),
    Matches(AMOUNT, {
      message: ({ property }) =>
        `${property} must be a non-negative amount with up to 2 decimals`,
    }),
  );

/** A percentage from 0 to 100 with up to 2 decimals. */
export const IsPercent = () =>
  applyDecorators(
    Transform(toText),
    IsString(),
    ValidateBy({
      name: 'isPercent',
      validator: {
        validate: (value: unknown) =>
          typeof value === 'string' &&
          PERCENT.test(value) &&
          new Decimal(value).lte(100),
        defaultMessage: (args) =>
          `${args?.property ?? 'value'} must be a percentage from 0 to 100 with up to 2 decimals`,
      },
    }),
  );

/** "3999.00", or null. Amounts leave the API as strings, never floats. */
export function moneyText(
  value: Decimal.Value | { toString(): string } | null | undefined,
): string | null {
  if (value === null || value === undefined) return null;
  return new Decimal(value.toString()).toFixed(2);
}
