import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';
import { IsDay } from '../../accounting/dto/common.dto.js';
import {
  toBoolean,
  trim,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';

const HTML_MAX = 200_000;

export const RequiredText = (max = 255, description?: string) =>
  applyDecorators(
    ApiProperty({ maxLength: max, description }),
    Transform(trim),
    IsString(),
    IsNotEmpty(),
    MaxLength(max),
  );

/** Null or empty clears it. */
export const OptionalText = (max = 255, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      maxLength: max,
      description,
    }),
    Transform(trimToNull),
    IsOptional(),
    IsString(),
    MaxLength(max),
  );

export const RequiredHtml = () => RequiredText(HTML_MAX, 'HTML');
export const OptionalHtml = () => OptionalText(HTML_MAX, 'HTML');

/** A path of the website, or a web address. */
export const LINK = /^(?:https?:\/\/\S+|\/(?!\/)\S*|#\S*|mailto:\S+|tel:\S+)$/i;

export const OptionalLink = () =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      example: '/shop',
      description: 'A path of the website, or a web address',
    }),
    Transform(trimToNull),
    IsOptional(),
    MaxLength(1000),
    Matches(LINK, { message: '$property must be a path or a web address' }),
  );

export const WebAddress = () =>
  applyDecorators(
    ApiProperty({ example: 'https://youtu.be/dQw4w9WgXcQ' }),
    Transform(trim),
    MaxLength(1000),
    IsUrl({ protocols: ['http', 'https'], require_protocol: true }),
  );

export const Flag = (byDefault: boolean, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ default: byDefault, description }),
    IsOptionalNotNull(),
    IsBoolean(),
  );

export const SortOrderField = () =>
  applyDecorators(
    ApiPropertyOptional({ default: 0, description: 'Lowest first' }),
    IsOptionalNotNull(),
    IsInt(),
    Min(0),
    Max(1_000_000),
  );

export const Stars = () =>
  applyDecorators(
    ApiProperty({ minimum: 1, maximum: 5 }),
    Type(() => Number),
    IsInt(),
    Min(1),
    Max(5),
  );

export const Day = (field: string, description?: string) =>
  applyDecorators(
    ApiProperty({ type: String, example: '2026-12-08', description }),
    IsDay(field),
  );

/** A calendar day that may be left out or null. */
export const OptionalDay = (field: string, description?: string) =>
  applyDecorators(
    ApiPropertyOptional({
      type: String,
      nullable: true,
      example: '2026-12-08',
      description,
    }),
    IsOptional(),
    IsDay(field),
  );

export const OptionalId = (description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: String, nullable: true, description }),
    IsOptional(),
    IsUUID(),
  );

/** An online store; null: all of them. */
export const StoreField = () =>
  OptionalId('An online store (ONLINE branch); null: every store');

export const BooleanQuery = (description?: string) =>
  applyDecorators(
    ApiPropertyOptional({ type: Boolean, description }),
    Transform(toBoolean),
    IsOptional(),
    IsBoolean(),
  );
