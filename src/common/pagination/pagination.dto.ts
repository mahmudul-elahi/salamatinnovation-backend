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

/** The largest page of a list for staff (many screens page on the client). */
export const MAX_LIMIT = 1000;
/** The largest page of a storefront list, which anyone can ask for. */
export const MAX_SHOP_LIMIT = 100;

const LIST_LIMITS = new WeakMap<object, number>();

/** The largest `limit` of a list query made with PickType or the like. */
export const ListLimit =
  (max: number): ClassDecorator =>
  (target) => {
    LIST_LIMITS.set(target, max);
  };

/**
 * `limit` at most what the query's `maxLimit()` allows, so a list can allow
 * less without redeclaring the field (class-validator would keep the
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
  // A mapped type (PickType, OmitType, IntersectionType) copies the fields
  // but not the methods, so it names its limit with @ListLimit().
  if (object instanceof PaginationDto) return object.maxLimit();
  const type = (object as object | undefined)?.constructor;
  return (type && LIST_LIMITS.get(type)) ?? MAX_SHOP_LIMIT;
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

  /** The largest `limit` this list takes. */
  maxLimit(): number {
    return MAX_LIMIT;
  }

  get skip(): number {
    return (this.page - 1) * this.limit;
  }
}

/** Pages of a storefront list. */
export class ShopPaginationDto extends PaginationDto {
  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: MAX_SHOP_LIMIT })
  override limit: number = 20;

  override maxLimit(): number {
    return MAX_SHOP_LIMIT;
  }
}
