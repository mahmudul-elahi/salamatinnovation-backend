import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  PartialType,
} from '@nestjs/swagger';
import { ReviewStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { ContentImageDto } from './content.dto.js';
import { BooleanQuery, OptionalText, RequiredText, Stars } from './fields.js';

const COMMENT_MAX = 5000;

export class ReviewProductDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
}

/** A review as anyone may read it. */
export class ShopReviewDto {
  @ApiProperty() id!: string;
  @ApiProperty() customerName!: string;
  @ApiProperty() rating!: number;
  @ApiProperty({ type: String, nullable: true }) comment!: string | null;
  @ApiProperty({ type: String, nullable: true }) reply!: string | null;
  @ApiProperty({ description: 'Written by someone who bought it here' })
  isVerified!: boolean;
  @ApiProperty({ type: [ContentImageDto] }) images!: ContentImageDto[];
  @ApiProperty() createdAt!: Date;
}

export class MyReviewDto extends ShopReviewDto {
  @ApiProperty({ enum: ReviewStatus, enumName: 'ReviewStatus' })
  status!: ReviewStatus;
  @ApiProperty({ type: ReviewProductDto }) product!: ReviewProductDto;
}

export class ReviewDto extends MyReviewDto {
  @ApiProperty({ description: 'Typed in by staff' }) isStaffEntry!: boolean;
  @ApiProperty({ type: String, nullable: true }) orderNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) contactId!: string | null;
  @ApiProperty() updatedAt!: Date;
}

export class ReviewListDto {
  @ApiProperty({ type: [ReviewDto] }) items!: ReviewDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class MyReviewListDto {
  @ApiProperty({ type: [MyReviewDto] }) items!: MyReviewDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class ReviewQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ReviewStatus, enumName: 'ReviewStatus' })
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;
  @ApiPropertyOptional({ minimum: 1, maximum: 5 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number;
  @ApiPropertyOptional() @IsOptional() @IsUUID() productId?: string;
  @BooleanQuery('Typed in by staff') isStaffEntry?: boolean;
}

class StaffReviewFieldsDto {
  @RequiredText() customerName!: string;
  @Stars() rating!: number;
  @OptionalText(COMMENT_MAX) comment?: string | null;
}

class ModerationDto {
  @ApiPropertyOptional({ enum: ReviewStatus, enumName: 'ReviewStatus' })
  @IsOptional()
  @IsEnum(ReviewStatus)
  status?: ReviewStatus;
  @OptionalText(COMMENT_MAX, "The shop's answer, shown under it")
  reply?: string | null;
}

export class CreateReviewDto extends IntersectionType(
  StaffReviewFieldsDto,
  ModerationDto,
) {
  @ApiProperty() @IsUUID() productId!: string;
}

/** Name, rating and comment: of reviews staff typed in only. */
export class UpdateReviewDto extends IntersectionType(
  PartialType(StaffReviewFieldsDto, UPDATE_DTO_OPTIONS),
  ModerationDto,
) {}

export class RatingSummaryDto {
  @ApiProperty({ type: Number, nullable: true, example: 4.6 })
  average!: number | null;
  @ApiProperty() count!: number;
  @ApiProperty({
    description: 'Reviews per star',
    example: { 1: 0, 2: 0, 3: 1, 4: 2, 5: 9 },
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  stars!: Record<string, number>;
}

export class ReviewSummaryDto extends RatingSummaryDto {
  @ApiProperty({
    example: { PENDING: 4, APPROVED: 12, REJECTED: 1 },
    type: 'object',
    additionalProperties: { type: 'number' },
  })
  statuses!: Record<string, number>;
  @ApiProperty({ description: 'Approved, by someone who bought it here' })
  verified!: number;
}

export class ShopReviewListDto {
  @ApiProperty({ type: RatingSummaryDto }) summary!: RatingSummaryDto;
  @ApiProperty({ type: [ShopReviewDto] }) items!: ShopReviewDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

/** What a customer writes. */
export class SaveMyReviewDto {
  @Stars() rating!: number;
  @OptionalText(COMMENT_MAX) comment?: string | null;
}

export class ReviewableItemDto {
  @ApiProperty() orderItemId!: string;
  @ApiProperty() orderNumber!: string;
  @ApiProperty() orderedAt!: Date;
  @ApiProperty({ type: ReviewProductDto }) product!: ReviewProductDto;
  @ApiProperty() variantName!: string;
  @ApiProperty({ type: String, nullable: true }) imageUrl!: string | null;
  @ApiProperty({ type: MyReviewDto, nullable: true, description: 'If written' })
  review!: MyReviewDto | null;
}

export class ReviewableItemListDto {
  @ApiProperty({ type: [ReviewableItemDto] }) items!: ReviewableItemDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
