import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { normalizeTags, SLUG_PATTERN } from '../catalog-text.js';

export const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** Trims; an empty string clears the field (null). */
export const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const text = value.trim();
  return text === '' ? null : text;
};

export const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Optional slug; generated from the name when left out. */
export const SlugField = () =>
  applyDecorators(
    ApiPropertyOptional({
      example: 'samsung-galaxy-s24',
      description:
        'URL name: lower-case letters, digits and dashes. Default: made from the name when created; kept when the name changes.',
    }),
    Transform(trim),
    IsOptional(),
    IsString(),
    MaxLength(200),
    Matches(SLUG_PATTERN, {
      message: 'slug may hold lower-case letters, digits and single dashes',
    }),
  );

/** Tags as a list or a comma-separated string. */
export const TagsField = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: [String],
      example: ['smartphone', '5g'],
      description: 'A list, or one comma-separated string',
    }),
    Transform(({ value }) => normalizeTags(value)),
    IsOptional(),
    IsArray(),
    ArrayMaxSize(50),
    IsString({ each: true }),
    MaxLength(100, { each: true }),
  );
