import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
} from '@nestjs/swagger';
import { SliderPlacement } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { ShopPaginationDto } from '../../common/pagination/pagination.dto.js';
import {
  BlogCategoryDto,
  BlogPostDto,
  FaqDto,
  HappyCustomerDto,
  PopupDto,
  PressArticleDto,
  SliderDto,
  TeamMemberDto,
} from '../cms/dto/content.dto.js';
import { ApplyForJobDto } from '../cms/dto/inbox.dto.js';
import { ProductCardDto, StoreQueryDto } from './catalogue/catalogue.dto.js';

export class StorePageQueryDto extends IntersectionType(
  ShopPaginationDto,
  StoreQueryDto,
) {
  // Mapped types don't copy getters.
  get skip(): number {
    return (this.page - 1) * this.limit;
  }
}

export class SliderQueryDto extends StoreQueryDto {
  @ApiPropertyOptional({ enum: SliderPlacement, enumName: 'SliderPlacement' })
  @IsOptional()
  @IsEnum(SliderPlacement)
  placement?: SliderPlacement;
}

export class SitePageQueryDto {
  @ApiProperty({ description: "The online store's slug" })
  @IsString()
  @MaxLength(255)
  store!: string;
}

export const BLOG_LISTS = ['featured', 'trending', 'popular'] as const;

export class BlogQueryDto extends ShopPaginationDto {
  @ApiPropertyOptional({ enum: BLOG_LISTS })
  @IsOptional()
  @IsIn(BLOG_LISTS)
  list?: (typeof BLOG_LISTS)[number];
  @ApiPropertyOptional({ description: 'A slug' })
  @IsOptional()
  @IsString()
  category?: string;
  @ApiPropertyOptional({ description: 'A slug' })
  @IsOptional()
  @IsString()
  tag?: string;
}

export class SiteSliderListDto {
  @ApiProperty({ type: [SliderDto] }) items!: SliderDto[];
}
export class SitePopupDto {
  @ApiProperty({ type: PopupDto, nullable: true }) popup!: PopupDto | null;
}
export class SiteReelDto {
  @ApiProperty() id!: string;
  @ApiProperty() videoUrl!: string;
  @ApiProperty({ type: ProductCardDto }) product!: ProductCardDto;
}
export class SiteReelListDto {
  @ApiProperty({ type: [SiteReelDto] }) items!: SiteReelDto[];
}
export class SiteFaqListDto {
  @ApiProperty({ type: [FaqDto] }) items!: FaqDto[];
}
export class SiteTeamListDto {
  @ApiProperty({ type: [TeamMemberDto] }) items!: TeamMemberDto[];
}
export class SiteBlogCategoryDto extends OmitType(BlogCategoryDto, [
  'postCount',
] as const) {}
export class SiteBlogCategoryListDto {
  @ApiProperty({ type: [SiteBlogCategoryDto] }) items!: SiteBlogCategoryDto[];
}
/** Without the text. */
export class BlogCardDto extends OmitType(BlogPostDto, ['content'] as const) {}
export class BlogCardListDto {
  @ApiProperty({ type: [BlogCardDto] }) items!: BlogCardDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
export class SiteBlogPostDto extends BlogPostDto {
  @ApiProperty({ type: [BlogCardDto] }) related!: BlogCardDto[];
}
export class SiteHappyCustomerListDto {
  @ApiProperty({ type: [HappyCustomerDto] }) items!: HappyCustomerDto[];
}
export class SitePressListDto {
  @ApiProperty({ type: [PressArticleDto] }) items!: PressArticleDto[];
}

export class JobApplicationFormDto extends ApplyForJobDto {
  @ApiProperty({
    type: 'string',
    format: 'binary',
    description: 'PDF or Word, at most 2 MB',
  })
  declare cv: unknown;
  @ApiPropertyOptional({
    type: 'string',
    format: 'binary',
    description: 'An image, at most 2 MB',
  })
  declare photo?: unknown;
}
