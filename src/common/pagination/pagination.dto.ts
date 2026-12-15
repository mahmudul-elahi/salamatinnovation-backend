import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Min,
  ValidateBy,
  type ValidationArguments,
} from 'class-validator';
import type { SortOrder } from './order-by.js';

/** The usual largest page. */
export const MAX_LIMIT = 100;
/** The largest page of the lists that allow more (screens that page on the client). */
export const MAX_LARGE_LIMIT = 1000;

/**
 * `limit` at most what the query's `maxLimit()` allows, so a list can allow
 * more without redeclaring the field (class-validator would keep the
 * parent's rule too).
 */
const WithinMaxLimit = () =>
  ValidateBy({
    name: 'withinMaxLimit',
    validator: {
      validate: (value: unknown, args?: ValidationArguments) =>
        typeof value === 'number' && value <= maxLimitOf(args?.object),
      defaultMessage: (args?: ValidationArguments) =>
        `limit must not be greater than ${maxLimitOf(args?.object)}`,
    },
  });

function maxLimitOf(object: unknown): number {
  return object instanceof PaginationDto ? object.maxLimit() : MAX_LIMIT;
}

export class PaginationDto {
  @ApiPropertyOptional({ default: 1, minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  page: number = 1;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: MAX_LIMIT })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @WithinMaxLimit()
  @IsOptional()
  limit: number = 20;

  @ApiPropertyOptional({ description: 'Search term' })
  @IsString()
  @IsOptional()
  search?: string;

  /**
   * Free text from the client: validate per endpoint with `toOrderBy()`.
   * Not in the OpenAPI document here, because most lists have a fixed order
   * and ignore it. A list that sorts by it overrides it with
   * `@ApiPropertyOptional({ enum: FIELDS })` and `@IsIn(FIELDS)`.
   */
  @IsString()
  @IsOptional()
  sortBy?: string;

  @ApiPropertyOptional({ enum: ['asc', 'desc'], default: 'desc' })
  @IsIn(['asc', 'desc'])
  @IsOptional()
  sortOrder: SortOrder = 'desc';

  /** The largest `limit` this list takes; lists that allow more override it. */
  maxLimit(): number {
    return MAX_LIMIT;
  }

  get skip(): number {
    return (this.page - 1) * this.limit;
  }
}

/** Documents `limit` on a list that takes up to `MAX_LARGE_LIMIT` rows. */
export const LargeLimit = (description?: string) =>
  ApiPropertyOptional({
    default: 20,
    minimum: 1,
    maximum: MAX_LARGE_LIMIT,
    description,
  });
