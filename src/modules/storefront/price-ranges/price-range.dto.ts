import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MAX_LIMIT } from '../../../common/pagination/pagination.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { IsMoney } from '../../../common/validation/money.js';
import { toBoolean } from '../../catalog/dto/catalog-fields.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreatePriceRangeDto {
  @ApiProperty({ example: 'Under 20,000', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  label!: string;

  @ApiProperty({ example: '0.00', description: 'Included' })
  @IsMoney()
  minPrice!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '20000.00',
    description: 'Included; null means "and above". Ranges may overlap.',
  })
  @IsOptional()
  @IsMoney()
  maxPrice?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ default: 0, description: 'Lowest first' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sortOrder?: number;
}

export class UpdatePriceRangeDto extends PartialType(
  CreatePriceRangeDto,
  UPDATE_DTO_OPTIONS,
) {}

export class PriceRangeQueryDto {
  @ApiPropertyOptional({ type: Boolean })
  @Transform(toBoolean)
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_LIMIT,
    description: 'At most this many; default all (the list has no pages)',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_LIMIT)
  limit?: number;
}

export class PriceRangeDto {
  @ApiProperty() id!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ example: '0.00' }) minPrice!: string;
  @ApiProperty({ type: String, nullable: true, example: '20000.00' })
  maxPrice!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() sortOrder!: number;
  @ApiProperty({
    description:
      'Products the storefront shows for this range now (GET /storefront/products?minPrice=&maxPrice=)',
  })
  productCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PriceRangeListDto {
  @ApiProperty({ type: [PriceRangeDto] }) items!: PriceRangeDto[];
}

/** What the storefront needs for a filter chip. */
export class ShopPriceRangeDto {
  @ApiProperty() id!: string;
  @ApiProperty() label!: string;
  @ApiProperty({ example: '0.00' }) minPrice!: string;
  @ApiProperty({ type: String, nullable: true, example: '20000.00' })
  maxPrice!: string | null;
  @ApiProperty() productCount!: number;
}

export class ShopPriceRangeListDto {
  @ApiProperty({ type: [ShopPriceRangeDto] }) items!: ShopPriceRangeDto[];
}
