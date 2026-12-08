import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { trim, trimToNull } from '../../catalog/dto/catalog-fields.js';

export class CreateEliteTierDto {
  @ApiProperty({ example: 'Gold' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  tagline?: string | null;

  @ApiPropertyOptional({ type: [String], example: ['Free delivery in Dhaka'] })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @IsNotEmpty({ each: true })
  @MaxLength(500, { each: true })
  benefits?: string[];

  @ApiProperty({ example: 1000, description: 'Points needed' })
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  minPoints!: number;
}

export class UpdateEliteTierDto extends PartialType(
  CreateEliteTierDto,
  UPDATE_DTO_OPTIONS,
) {}

export class EliteTierDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) tagline!: string | null;
  @ApiProperty({ type: [String] }) benefits!: string[];
  @ApiProperty() minPoints!: number;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) bannerUrl!: string | null;
}

export class EliteTierListDto {
  @ApiProperty({ type: [EliteTierDto], description: 'Lowest first' })
  items!: EliteTierDto[];
}

export class LoyaltyEntryDto {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'Below 0: taken back' }) points!: number;
  @ApiProperty({ type: String, nullable: true }) orderNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The tier these points lifted the customer to',
  })
  tierReached!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class LoyaltyDto implements PaginatedResult<LoyaltyEntryDto> {
  @ApiProperty() points!: number;
  @ApiProperty({ type: EliteTierDto, nullable: true })
  tier!: EliteTierDto | null;
  @ApiProperty({ type: EliteTierDto, nullable: true })
  nextTier!: EliteTierDto | null;
  @ApiProperty({ type: [LoyaltyEntryDto], description: 'Newest first' })
  items!: LoyaltyEntryDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
