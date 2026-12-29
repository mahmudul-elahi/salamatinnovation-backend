import {
  ApiProperty,
  ApiPropertyOptional,
  IntersectionType,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { SliderPlacement, Weekday } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsISO8601,
  IsOptional,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  SlugField,
  TagsField,
  trimToNull,
} from '../../catalog/dto/catalog-fields.js';
import {
  BooleanQuery,
  Day,
  OptionalDay,
  Flag,
  OptionalHtml,
  OptionalId,
  OptionalLink,
  OptionalText,
  RequiredHtml,
  RequiredText,
  SortOrderField,
  Stars,
  StoreField,
  WebAddress,
} from './fields.js';
import { BLOCK_TYPES, CONTAINER_BLOCK_TYPES } from '../page-blocks.js';

// What staff send, and the same fields with the saved record's own added
// (ids, dates, image links) as everyone reads them.

export class ContentRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class SavedDto {
  @ApiProperty() id!: string;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

class OfStoreDto extends SavedDto {
  @ApiProperty({ type: ContentRefDto, nullable: true })
  storefront!: ContentRefDto | null;
}

const Link = () => ApiProperty({ type: String, nullable: true });

export class StoreContentQueryDto extends PaginationDto {
  @ApiPropertyOptional({ description: 'An online store' })
  @IsOptional()
  @IsUUID()
  storefrontId?: string;
}

// --------------------------------------------------------------------- pages

export class CreatePageDto {
  @ApiProperty({ description: 'An online store (ONLINE branch)' })
  @IsUUID()
  storefrontId!: string;
  @RequiredText() title!: string;
  @SlugField() slug?: string;
  @OptionalHtml() description?: string | null;
  @OptionalText(255) metaTitle?: string | null;
  @OptionalText(500) metaDescription?: string | null;
  @TagsField() tags?: string[];
  @Flag(true, 'Off: the website does not show the page') isActive?: boolean;
}
/** A page stays with its store. */
export class UpdatePageDto extends PartialType(
  OmitType(CreatePageDto, ['storefrontId'] as const),
  UPDATE_DTO_OPTIONS,
) {}
class PageImagesDto extends OfStoreDto {
  @Link() primaryLogoUrl!: string | null;
  @Link() secondaryLogoUrl!: string | null;
  @Link() shopBannerUrl!: string | null;
  @Link() infoBannerUrl!: string | null;
}
class ShownPageDto extends IntersectionType(CreatePageDto, PageImagesDto) {}
export class PageDto extends ShownPageDto {
  @ApiProperty({
    type: ContentRefDto,
    nullable: true,
    description: 'Null for pages made before 2026-12-30',
  })
  createdBy!: ContentRefDto | null;
}

export class PageBlockDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    enum: BLOCK_TYPES,
    example: 'section',
    description: `Only ${CONTAINER_BLOCK_TYPES.join(', ')} may have children`,
  })
  type!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description:
      "The block's settings, as the page builder writes them; the server keeps them as they are. A key ending in url, href, src or link (at any depth) must be a path or a web address.",
  })
  props!: Record<string, unknown>;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({ type: () => [PageBlockDto] }) children!: PageBlockDto[];
}
export class SavePageBlocksDto {
  @ApiProperty({
    type: [PageBlockDto],
    description: 'The whole tree; replaces the old one',
  })
  @IsArray()
  blocks!: object[];
}
export class PageBlocksDto {
  @ApiProperty({ type: [PageBlockDto] }) blocks!: PageBlockDto[];
}
export class SitePageDto extends IntersectionType(
  ShownPageDto,
  PageBlocksDto,
) {}

// ------------------------------------------------------------ sliders, popups

export class CreateSliderDto {
  @StoreField() storefrontId?: string | null;
  @ApiPropertyOptional({
    enum: SliderPlacement,
    enumName: 'SliderPlacement',
    default: SliderPlacement.SLIDE,
  })
  @IsOptionalNotNull()
  @IsEnum(SliderPlacement)
  placement?: SliderPlacement;
  @OptionalText() heading?: string | null;
  @OptionalText() text?: string | null;
  @OptionalText() shortText?: string | null;
  @OptionalText(100) buttonText?: string | null;
  @OptionalLink() url?: string | null;
  @SortOrderField() sortOrder?: number;
  @Flag(true) isActive?: boolean;
}
export class UpdateSliderDto extends PartialType(
  CreateSliderDto,
  UPDATE_DTO_OPTIONS,
) {}
class SliderImagesDto extends OfStoreDto {
  @Link() imageUrl!: string | null;
}
export class SliderDto extends IntersectionType(
  CreateSliderDto,
  SliderImagesDto,
) {}

export class CreatePopupDto {
  @RequiredText() name!: string;
  @OptionalLink() url?: string | null;
  @Flag(false, 'Switching one on switches the others off') isActive?: boolean;
}
export class UpdatePopupDto extends PartialType(
  CreatePopupDto,
  UPDATE_DTO_OPTIONS,
) {}
class PopupImagesDto extends SavedDto {
  @Link() imageUrl!: string | null;
  @Link() mobileImageUrl!: string | null;
}
export class PopupDto extends IntersectionType(
  CreatePopupDto,
  PopupImagesDto,
) {}

// --------------------------------------------------------------------- reels

export class CreateReelDto {
  @ApiProperty() @IsUUID() productId!: string;
  @WebAddress() videoUrl!: string;
  @Flag(true) isActive?: boolean;
}
export class UpdateReelDto extends PartialType(
  CreateReelDto,
  UPDATE_DTO_OPTIONS,
) {}
class ReelProductDto extends SavedDto {
  @ApiProperty({ type: ContentRefDto }) product!: ContentRefDto;
}
export class ReelDto extends IntersectionType(CreateReelDto, ReelProductDto) {}

// ---------------------------------------------------------------------- FAQs

export class CreateFaqCategoryDto {
  @RequiredText() name!: string;
  @SlugField() slug?: string;
  @SortOrderField() sortOrder?: number;
  @Flag(true) isActive?: boolean;
}
export class UpdateFaqCategoryDto extends PartialType(
  CreateFaqCategoryDto,
  UPDATE_DTO_OPTIONS,
) {}
export class FaqCategoryDto extends IntersectionType(
  CreateFaqCategoryDto,
  SavedDto,
) {}
export class ActiveQueryDto extends PaginationDto {
  @BooleanQuery() isActive?: boolean;
}

export class CreateFaqDto {
  @StoreField() storefrontId?: string | null;
  @OptionalId() categoryId?: string | null;
  @RequiredText(2000) question!: string;
  @RequiredHtml() answer!: string;
  @OptionalText(2000, 'In Bangla') questionBn?: string | null;
  @OptionalHtml() answerBn?: string | null;
  @SortOrderField() sortOrder?: number;
  @Flag(true) isActive?: boolean;
}
export class UpdateFaqDto extends PartialType(
  CreateFaqDto,
  UPDATE_DTO_OPTIONS,
) {}
class FaqRefsDto extends OfStoreDto {
  @ApiProperty({ type: ContentRefDto, nullable: true })
  category!: ContentRefDto | null;
  @ApiProperty({ description: 'Times it was opened on the website' })
  views!: number;
}
export class FaqDto extends IntersectionType(CreateFaqDto, FaqRefsDto) {}

// ---------------------------------------------------------------------- news

export class CreateNewsDto {
  @StoreField() storefrontId?: string | null;
  @RequiredText() heading!: string;
  @OptionalText() name?: string | null;
  @SlugField() slug?: string;
  @OptionalHtml() description?: string | null;
  @OptionalText(255, 'SEO title') metaTitle?: string | null;
  @OptionalText(500, 'SEO description') metaDescription?: string | null;
  @Flag(true) isActive?: boolean;
}
export class UpdateNewsDto extends PartialType(
  CreateNewsDto,
  UPDATE_DTO_OPTIONS,
) {}
class NewsImagesDto extends OfStoreDto {
  @Link() imageUrl!: string | null;
}
export class NewsDto extends IntersectionType(CreateNewsDto, NewsImagesDto) {}

// ---------------------------------------------------------------------- blog

export class CreateBlogCategoryDto {
  @RequiredText() name!: string;
  @SlugField() slug?: string;
  @OptionalText() icon?: string | null;
  @OptionalText() color?: string | null;
  @OptionalHtml() description?: string | null;
  @Flag(true) isActive?: boolean;
}
export class UpdateBlogCategoryDto extends PartialType(
  CreateBlogCategoryDto,
  UPDATE_DTO_OPTIONS,
) {}
class PostCountDto extends SavedDto {
  @ApiProperty({ description: 'Its blog posts, drafts too' })
  postCount!: number;
}
export class BlogCategoryDto extends IntersectionType(
  CreateBlogCategoryDto,
  PostCountDto,
) {}

export class CreateBlogTagDto {
  @RequiredText() name!: string;
  @SlugField() slug?: string;
}
export class UpdateBlogTagDto extends PartialType(
  CreateBlogTagDto,
  UPDATE_DTO_OPTIONS,
) {}
export class BlogTagDto extends IntersectionType(
  CreateBlogTagDto,
  PostCountDto,
) {}

class SlugRefDto extends ContentRefDto {
  @ApiProperty() slug!: string;
}

class BlogPostFieldsDto {
  @ApiProperty() @IsUUID() categoryId!: string;
  @RequiredText() title!: string;
  @SlugField() slug?: string;
  @OptionalText(500) excerpt?: string | null;
  @RequiredHtml() content!: string;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Minutes' })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1000)
  readingTime?: number | null;
  @Flag(false) isFeatured?: boolean;
  @Flag(false) isTrending?: boolean;
  @Flag(false) isPopular?: boolean;
  @Flag(false, 'On top of the list; a newly pinned post comes last')
  isPinned?: boolean;
  @Flag(false) isPublished?: boolean;
  @ApiPropertyOptional({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Not shown before this; default when it is published',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  publishedAt?: string | null;
  @OptionalText(191) metaTitle?: string | null;
  @OptionalText(255) metaDescription?: string | null;
  @OptionalText(191) metaKeywords?: string | null;
}
export class CreateBlogPostDto extends BlogPostFieldsDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  tagIds?: string[];
}
export class UpdateBlogPostDto extends PartialType(
  CreateBlogPostDto,
  UPDATE_DTO_OPTIONS,
) {}
class BlogPostRefsDto extends SavedDto {
  @ApiProperty({ type: SlugRefDto }) category!: SlugRefDto;
  @ApiProperty({ type: ContentRefDto, nullable: true })
  author!: ContentRefDto | null;
  @ApiProperty({ type: [SlugRefDto] }) tags!: SlugRefDto[];
  @ApiProperty() views!: number;
  @Link() thumbnailUrl!: string | null;
  @Link() bannerUrl!: string | null;
}
export class BlogPostDto extends IntersectionType(
  BlogPostFieldsDto,
  BlogPostRefsDto,
) {}
export class BlogPostQueryDto extends PaginationDto {
  @ApiPropertyOptional() @IsOptional() @IsUUID() categoryId?: string;
  @BooleanQuery() isPublished?: boolean;
  @BooleanQuery('The pinned posts, in their order') isPinned?: boolean;
}
export class PinnedOrderDto {
  @ApiProperty({
    type: [String],
    description: 'Every pinned post, first first',
  })
  @IsArray()
  @ArrayMaxSize(1000)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

// ------------------------------------------------------------- team, outlets

export class CreateTeamMemberDto {
  @StoreField() storefrontId?: string | null;
  @RequiredText() name!: string;
  @RequiredText() designation!: string;
  @OptionalHtml() about?: string | null;
  @SortOrderField() sortOrder?: number;
  @Flag(true, 'Off: not shown on the website') isActive?: boolean;
}
export class UpdateTeamMemberDto extends PartialType(
  CreateTeamMemberDto,
  UPDATE_DTO_OPTIONS,
) {}
class TeamPhotoDto extends OfStoreDto {
  @Link() photoUrl!: string | null;
}
export class TeamMemberDto extends IntersectionType(
  CreateTeamMemberDto,
  TeamPhotoDto,
) {}

const Time = (field: string) => (target: object, key: string) => {
  ApiProperty({ example: '10:00', description: '24 hours' })(target, key);
  Matches(/^(?:[01]\d|2[0-3]):[0-5]\d$/, {
    message: `${field} must be HH:MM, 24 hours`,
  })(target, key);
};

const Place = () => (target: object, key: string) => {
  ApiPropertyOptional({ type: Number, nullable: true })(target, key);
  IsOptional()(target, key);
  IsInt()(target, key);
};

export class CreateOutletDto {
  @RequiredText() name!: string;
  @SlugField() slug?: string;
  @OptionalHtml() description?: string | null;
  @OptionalText(20) phone?: string | null;
  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trimToNull)
  @IsOptional()
  @IsEmail()
  @MaxLength(255)
  email?: string | null;
  @OptionalText(500) address?: string | null;
  @Place() districtId?: number | null;
  @Place() areaId?: number | null;
  @OptionalText(20) postalCode?: string | null;
  @OptionalLink() googleMapUrl?: string | null;
  @Time('opensAt') opensAt!: string;
  @Time('closesAt') closesAt!: string;
  @ApiPropertyOptional({ enum: Weekday, enumName: 'Weekday', nullable: true })
  @IsOptional()
  @IsEnum(Weekday)
  closedOn?: Weekday | null;
  @Flag(true) isActive?: boolean;
}
export class UpdateOutletDto extends PartialType(
  CreateOutletDto,
  UPDATE_DTO_OPTIONS,
) {}
export class ContentImageDto {
  @ApiProperty() id!: string;
  @ApiProperty() url!: string;
}
class PlaceRefDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}
class OutletImagesDto extends SavedDto {
  @Link() imageUrl!: string | null;
  @ApiProperty({ type: [ContentImageDto] }) images!: ContentImageDto[];
  @ApiProperty({ type: PlaceRefDto, nullable: true })
  district!: PlaceRefDto | null;
  @ApiProperty({ type: PlaceRefDto, nullable: true }) area!: PlaceRefDto | null;
}
export class OutletDto extends IntersectionType(
  CreateOutletDto,
  OutletImagesDto,
) {}

// ------------------------------------------------------------------- careers

export class CreateCareerDto {
  @RequiredText(255, 'The job title') heading!: string;
  @SlugField() slug?: string;
  @ApiPropertyOptional({ default: 1 })
  @IsOptionalNotNull()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  vacancies?: number;
  @RequiredText(100, 'Full time, part time...') type!: string;
  @OptionalText(100) salary?: string | null;
  @OptionalHtml() qualification?: string | null;
  @OptionalHtml() description?: string | null;
  @OptionalHtml() benefits?: string | null;
  @OptionalText() keywords?: string | null;
  @OptionalDay('deadline', 'The last day to apply; null: open')
  deadline?: string | null;
  @Flag(true) isActive?: boolean;
}
export class UpdateCareerDto extends PartialType(
  CreateCareerDto,
  UPDATE_DTO_OPTIONS,
) {}
class CareerImageDto extends SavedDto {
  @Link() imageUrl!: string | null;
}
export class CareerDto extends IntersectionType(
  CreateCareerDto,
  CareerImageDto,
) {}

// ------------------------------------------------------------------ showcase

export class CreateHappyCustomerDto {
  @RequiredText() name!: string;
  @RequiredText(2000) quote!: string;
  @Stars() rating!: number;
  @OptionalText(255, 'What they bought') product?: string | null;
  @Day('date') date!: string;
  @Flag(true) isActive?: boolean;
}
export class UpdateHappyCustomerDto extends PartialType(
  CreateHappyCustomerDto,
  UPDATE_DTO_OPTIONS,
) {}
class HappyPhotoDto extends SavedDto {
  @Link() photoUrl!: string | null;
}
export class HappyCustomerDto extends IntersectionType(
  CreateHappyCustomerDto,
  HappyPhotoDto,
) {}

export class CreatePressArticleDto {
  @RequiredText(255, 'The newspaper or channel') outlet!: string;
  @RequiredText() headline!: string;
  @WebAddress() url!: string;
  @Day('date') date!: string;
  @Flag(true) isActive?: boolean;
}
export class UpdatePressArticleDto extends PartialType(
  CreatePressArticleDto,
  UPDATE_DTO_OPTIONS,
) {}
class PressLogoDto extends SavedDto {
  @Link() logoUrl!: string | null;
}
export class PressArticleDto extends IntersectionType(
  CreatePressArticleDto,
  PressLogoDto,
) {}

export class CreateVlogDto {
  @RequiredText() title!: string;
  @WebAddress() videoUrl!: string;
  @OptionalHtml() description?: string | null;
  @Day('date', 'Shown from this day on') date!: string;
  @Flag(true) isActive?: boolean;
}
export class UpdateVlogDto extends PartialType(
  CreateVlogDto,
  UPDATE_DTO_OPTIONS,
) {}
class VlogThumbnailDto extends SavedDto {
  @Link() thumbnailUrl!: string | null;
}
/** As the website shows it. */
export class SiteVlogDto extends IntersectionType(
  CreateVlogDto,
  VlogThumbnailDto,
) {}
export class VlogDto extends SiteVlogDto {
  @ApiProperty({
    type: ContentRefDto,
    nullable: true,
    description: 'Null for vlogs added before 2026-12-29',
  })
  createdBy!: ContentRefDto | null;
}
