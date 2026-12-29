import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { IsDay } from '../../accounting/dto/common.dto.js';
import { toBoolean } from '../../catalog/dto/catalog-fields.js';

export class GiftItemInputDto {
  @ApiProperty({ description: 'The product given free' })
  @IsUUID()
  productId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'One variant of it; left out when any variant may be given',
  })
  @IsOptional()
  @IsUUID()
  variantId?: string | null;

  @ApiPropertyOptional({ default: 1, minimum: 1, maximum: 1000 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  quantity?: number;
}

export class CreateGiftRuleDto {
  @ApiProperty({ description: 'The product that comes with the gifts' })
  @IsUUID()
  productId!: string;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-12-01',
    description: 'First day the gifts are given; null: from now on',
  })
  @IsOptional()
  @IsDay('startDate')
  startDate?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-12-31',
    description: 'Last day the gifts are given; null: no end',
  })
  @IsOptional()
  @IsDay('endDate')
  endDate?: string | null;

  @ApiProperty({ type: [GiftItemInputDto], description: 'The gifts, in order' })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => GiftItemInputDto)
  items!: GiftItemInputDto[];
}

export class UpdateGiftRuleDto extends PartialType(
  CreateGiftRuleDto,
  UPDATE_DTO_OPTIONS,
) {}

export class GiftRuleStatusDto {
  @ApiProperty()
  @IsBoolean()
  isActive!: boolean;
}

export class GiftRuleListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'The rule of this product' })
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class GiftProductRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  name!: string;
}

export class GiftVariantRefDto {
  @ApiProperty()
  id!: string;

  @ApiProperty()
  sku!: string;

  @ApiProperty({ example: '8GB / 128GB / Black' })
  name!: string;

  @ApiProperty({ type: String, nullable: true, example: '1499.00' })
  maxRetailPrice!: string | null;
}

export class GiftItemDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: GiftProductRefDto })
  product!: GiftProductRefDto;

  @ApiProperty({ type: GiftVariantRefDto, nullable: true })
  variant!: GiftVariantRefDto | null;

  @ApiProperty()
  quantity!: number;
}

export class GiftRuleDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ type: GiftProductRefDto })
  product!: GiftProductRefDto;

  @ApiProperty()
  isActive!: boolean;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-01' })
  startDate!: string | null;

  @ApiProperty({ type: String, nullable: true, example: '2026-12-31' })
  endDate!: string | null;

  @ApiProperty({ description: 'Given today: active, and within its days' })
  isRunning!: boolean;

  @ApiProperty({ type: [GiftItemDto] })
  items!: GiftItemDto[];

  @ApiProperty()
  createdAt!: Date;

  @ApiProperty()
  updatedAt!: Date;
}

export class GiftRuleListDto implements PaginatedResult<GiftRuleDto> {
  @ApiProperty({ type: [GiftRuleDto] })
  items!: GiftRuleDto[];

  @ApiProperty({ type: PaginationMetaDto })
  meta!: PaginationMetaDto;
}
