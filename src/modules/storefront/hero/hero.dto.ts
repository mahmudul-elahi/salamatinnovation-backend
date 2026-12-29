import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsISO8601,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  HeroCampaignStatus,
  HeroEventType,
  HeroPlacement,
  HeroVariant,
} from '@prisma/client';
import { enumCountsProperty } from '../../../common/openapi/enum-counts.js';
import { MAX_LIMIT } from '../../../common/pagination/pagination.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { UserRefDto } from '../../inventory/dto/common.dto.js';
import { DISPLAY_STATUSES, type DisplayStatus } from './hero-rules.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** The frontend's content document (`HeroCampaignContent`), stored as is. */
const CONTENT = {
  type: 'object',
  additionalProperties: true,
  description:
    "The Slider Studio's content document ({ topology, zones }), up to 1 MB. The API checks only this envelope.",
} as const;

const SCHEMA_VERSION = {
  description: "The content's schema version, as the studio writes it",
  example: 2,
  minimum: 1,
} as const;

// ------------------------------------------------------------------ inputs

export class CreateHeroCampaignDto {
  @ApiProperty({ example: 'Eid flash sale', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({
    enum: HeroPlacement,
    default: HeroPlacement.HOME_HERO,
  })
  @IsOptional()
  @IsEnum(HeroPlacement)
  placement?: HeroPlacement;

  @ApiPropertyOptional({
    description:
      'Start from this template: its content becomes the draft unless draft is sent too.',
  })
  @IsOptional()
  @IsUUID()
  templateId?: string;

  @ApiPropertyOptional({
    ...SCHEMA_VERSION,
    description: `${SCHEMA_VERSION.description}; required with draft`,
  })
  @ValidateIf((dto: CreateHeroCampaignDto) => dto.draft !== undefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  schemaVersion?: number;

  @ApiPropertyOptional({
    ...CONTENT,
    description: `${CONTENT.description} Required without templateId (a blank campaign the studio generated).`,
  })
  @ValidateIf((dto: CreateHeroCampaignDto) => !dto.templateId)
  @IsObject()
  draft?: Record<string, unknown>;
}

export class RenameHeroCampaignDto {
  @ApiProperty({ example: 'Eid flash sale', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;
}

export class SaveHeroDraftDto {
  @ApiProperty({
    description:
      'The campaign version this draft was edited from; an older one gets 409, so two editors never overwrite each other.',
    example: 3,
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty(SCHEMA_VERSION)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  schemaVersion!: number;

  @ApiProperty(CONTENT)
  @IsObject()
  draft!: Record<string, unknown>;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The template the draft now comes from (after "apply template"); left out keeps the current one.',
  })
  @IsOptional()
  @IsUUID()
  templateId?: string | null;
}

export class ScheduleHeroCampaignDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'date-time',
    example: '2026-12-20T00:00:00+06:00',
    description: 'null or left out: open start',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  startsAt?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'date-time',
    example: '2026-12-31T23:59:00+06:00',
    description: 'null or left out: open end',
  })
  @IsOptional()
  @IsISO8601({ strict: true })
  endsAt?: string | null;
}

export class HeroCampaignQueryDto {
  @ApiPropertyOptional({ enum: HeroCampaignStatus })
  @IsOptional()
  @IsEnum(HeroCampaignStatus)
  status?: HeroCampaignStatus;

  @ApiPropertyOptional({
    enum: HeroPlacement,
    default: HeroPlacement.HOME_HERO,
  })
  @IsOptional()
  @IsEnum(HeroPlacement)
  placement?: HeroPlacement;

  @ApiPropertyOptional({ description: 'Part of the name' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  search?: string;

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

export class CreateHeroSnapshotDto {
  @ApiPropertyOptional({
    maxLength: 120,
    description: 'Empty or left out: "Snapshot <date and time>"',
  })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class PreviewLinkQueryDto {
  @ApiPropertyOptional({ enum: ['DRAFT', 'PUBLISHED'], default: 'DRAFT' })
  @IsOptional()
  @IsIn(['DRAFT', 'PUBLISHED'])
  source?: 'DRAFT' | 'PUBLISHED';
}

export class CreateHeroTemplateDto {
  @ApiProperty({ example: 'Flash sale (cinema)', maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiPropertyOptional({ maxLength: 500, default: '' })
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  thumbnailUrl?: string | null;

  @ApiPropertyOptional({ default: 0, description: 'Lowest first' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sortOrder?: number;

  @ApiPropertyOptional({
    description:
      "Copy this campaign's draft as the template's content (instead of sending content)",
  })
  @IsOptional()
  @IsUUID()
  campaignId?: string;

  @ApiPropertyOptional({
    ...SCHEMA_VERSION,
    description: `${SCHEMA_VERSION.description}; required with content`,
  })
  @ValidateIf((dto: CreateHeroTemplateDto) => !dto.campaignId)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  schemaVersion?: number;

  @ApiPropertyOptional({
    ...CONTENT,
    description: `${CONTENT.description} Required without campaignId.`,
  })
  @ValidateIf((dto: CreateHeroTemplateDto) => !dto.campaignId)
  @IsObject()
  content?: Record<string, unknown>;
}

class HeroTemplateFieldsDto {
  @ApiProperty({ maxLength: 120 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @ApiProperty({ maxLength: 500 })
  @Transform(trim)
  @IsString()
  @MaxLength(500)
  description!: string;

  @ApiProperty({ type: String, nullable: true, maxLength: 2048 })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  thumbnailUrl!: string | null;

  @ApiProperty()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sortOrder!: number;
}

export class UpdateHeroTemplateDto extends PartialType(
  HeroTemplateFieldsDto,
  UPDATE_DTO_OPTIONS,
) {}

export class StartHeroExperimentDto {
  @ApiProperty({ description: 'Arm A: a published campaign' })
  @IsUUID()
  campaignAId!: string;

  @ApiProperty({ description: 'Arm B: another published campaign' })
  @IsUUID()
  campaignBId!: string;

  @ApiPropertyOptional({
    default: 50,
    minimum: 1,
    maximum: 99,
    description: 'Share of visitors who get A, in %',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  splitA?: number;
}

export class HeroEventDto {
  @ApiProperty({ description: 'The campaign the visitor saw' })
  @IsUUID()
  campaignId!: string;

  @ApiPropertyOptional({
    enum: ['A', 'B'],
    nullable: true,
    description: 'The A/B arm; null or left out outside a test',
  })
  @IsOptional()
  @IsIn(['A', 'B'])
  variant?: 'A' | 'B' | null;

  @ApiProperty({ enum: HeroEventType })
  @IsEnum(HeroEventType)
  event!: HeroEventType;
}

export class HeroEventsDto {
  @ApiProperty({ type: [HeroEventDto], minItems: 1, maxItems: 50 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => HeroEventDto)
  events!: HeroEventDto[];
}

export class HeroStatsQueryDto {
  @ApiPropertyOptional({
    example: '2026-12-01',
    description: 'First day (Asia/Dhaka), included; default 30 days ago',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'from must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'from must be a real date' })
  from?: string;

  @ApiPropertyOptional({
    example: '2026-12-31',
    description: 'Last day, included; default today',
  })
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'to must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'to must be a real date' })
  to?: string;
}

export class HeroPreviewQueryDto {
  @ApiProperty({ enum: ['DRAFT', 'PUBLISHED'] })
  @IsIn(['DRAFT', 'PUBLISHED'])
  source!: 'DRAFT' | 'PUBLISHED';

  @ApiProperty({
    description: 'Expiry, in Unix seconds, from the preview link',
  })
  @Type(() => Number)
  @IsInt()
  expires!: number;

  @ApiProperty({ description: 'Signature from the preview link' })
  @IsString()
  @MaxLength(128)
  token!: string;
}

// ----------------------------------------------------------------- outputs

const EVENT_COUNTS = enumCountsProperty(HeroEventType, 'Events by type');

export class HeroScheduleDto {
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  startsAt!: Date | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  endsAt!: Date | null;
}

export class HeroCampaignSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: HeroPlacement }) placement!: HeroPlacement;

  @ApiProperty({ enum: HeroCampaignStatus, description: 'As stored' })
  status!: HeroCampaignStatus;

  @ApiProperty({
    enum: DISPLAY_STATUSES,
    description:
      'For the campaign manager: LIVE is on the storefront now (both arms of a running A/B test are LIVE); ENDED is past its schedule.',
  })
  displayStatus!: DisplayStatus;

  @ApiProperty({
    enum: ['A', 'B'],
    nullable: true,
    description: 'Its arm in the running A/B test',
  })
  abVariant!: 'A' | 'B' | null;

  @ApiProperty(SCHEMA_VERSION) schemaVersion!: number;

  @ApiProperty({
    type: HeroScheduleDto,
    description: 'Empty unless status is SCHEDULED',
  })
  schedule!: HeroScheduleDto;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: Date | null;

  @ApiProperty({ type: String, nullable: true }) templateId!: string | null;

  @ApiProperty({
    description: 'Send it back with the next draft save',
    example: 3,
  })
  version!: number;

  @ApiProperty({ description: 'The draft differs from what is published' })
  hasUnpublishedChanges!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    example: 'cinema',
    description: "The draft's layout preset",
  })
  preset!: string | null;

  @ApiProperty() zoneCount!: number;
  @ApiProperty() slideCount!: number;

  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty({ type: UserRefDto, nullable: true })
  updatedBy!: UserRefDto | null;
}

export class HeroKpisDto {
  @ApiProperty({ description: 'LIVE and PUBLISHED campaigns' })
  active!: number;
  @ApiProperty() scheduled!: number;
  @ApiProperty() drafts!: number;
}

export class HeroCampaignListDto {
  @ApiProperty({ type: [HeroCampaignSummaryDto] })
  items!: HeroCampaignSummaryDto[];

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The campaign the storefront shows now when no A/B test runs (of the placement asked for)',
  })
  liveCampaignId!: string | null;

  @ApiProperty({
    type: HeroKpisDto,
    description: 'Over every campaign of the placement',
  })
  kpis!: HeroKpisDto;
}

export class HeroCampaignDto extends HeroCampaignSummaryDto {
  @ApiProperty(CONTENT) draft!: Record<string, unknown>;

  @ApiProperty({
    ...CONTENT,
    nullable: true,
    description: 'What the storefront shows; null until first published',
  })
  published!: Record<string, unknown> | null;
}

export class HeroMissingReferencesDto {
  @ApiProperty({ type: [String] }) productIds!: string[];
  @ApiProperty({ type: [String] }) variantIds!: string[];
  @ApiProperty({ type: [String] }) couponIds!: string[];
}

export class PublishedHeroCampaignDto extends HeroCampaignDto {
  @ApiProperty({
    type: HeroMissingReferencesDto,
    description:
      'Products, variants and coupons the published content points at that no longer exist (deleted or never saved). Publishing still happens; product layers fall back to their snapshot.',
  })
  missingReferences!: HeroMissingReferencesDto;
}

export class HeroSnapshotDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty(SCHEMA_VERSION) schemaVersion!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
}

export class HeroSnapshotListDto {
  @ApiProperty({ type: [HeroSnapshotDto], description: 'Newest first' })
  items!: HeroSnapshotDto[];
}

export class HeroSnapshotDetailsDto extends HeroSnapshotDto {
  @ApiProperty(CONTENT) content!: Record<string, unknown>;
}

export class HeroTemplateSummaryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ type: String, nullable: true }) thumbnailUrl!: string | null;
  @ApiProperty(SCHEMA_VERSION) schemaVersion!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'cinema',
    description: "The content's layout preset",
  })
  preset!: string | null;
  @ApiProperty() zoneCount!: number;
  @ApiProperty() slideCount!: number;
  @ApiProperty() sortOrder!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class HeroTemplateListDto {
  @ApiProperty({
    type: [HeroTemplateSummaryDto],
    description: 'In sortOrder, then by name',
  })
  items!: HeroTemplateSummaryDto[];
}

export class HeroTemplateDto extends HeroTemplateSummaryDto {
  @ApiProperty(CONTENT) content!: Record<string, unknown>;
}

export class HeroCampaignRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class HeroArmDto {
  @ApiProperty({ type: HeroCampaignRefDto }) campaign!: HeroCampaignRefDto;
  @ApiProperty(EVENT_COUNTS) counts!: Record<HeroEventType, number>;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 4.2,
    description:
      'CTA, hotspot and coupon clicks per 100 impressions, one decimal; null without impressions',
  })
  clickRate!: number | null;
}

export class HeroExperimentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: HeroPlacement }) placement!: HeroPlacement;
  @ApiProperty({ description: 'Share of visitors who get A, in %' })
  splitA!: number;
  @ApiProperty() startedAt!: Date;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'null while it runs',
  })
  stoppedAt!: Date | null;
  @ApiProperty({
    type: HeroArmDto,
    description: 'Counted from startedAt to stoppedAt (whole days)',
  })
  a!: HeroArmDto;
  @ApiProperty({ type: HeroArmDto }) b!: HeroArmDto;
}

export class HeroExperimentListDto {
  @ApiProperty({
    type: [HeroExperimentDto],
    description: 'Running first, then newest',
  })
  items!: HeroExperimentDto[];
}

export class HeroStatDayDto {
  @ApiProperty({ example: '2026-12-09' }) day!: string;
  @ApiProperty({
    enum: HeroVariant,
    description: 'NONE: shown outside an A/B test',
  })
  variant!: HeroVariant;
  @ApiProperty(EVENT_COUNTS) counts!: Record<HeroEventType, number>;
}

export class HeroStatsDto {
  @ApiProperty({ example: '2026-11-10' }) from!: string;
  @ApiProperty({ example: '2026-12-09' }) to!: string;
  @ApiProperty(EVENT_COUNTS) totals!: Record<HeroEventType, number>;
  @ApiProperty({
    type: [HeroStatDayDto],
    description: 'Days with events, oldest first',
  })
  days!: HeroStatDayDto[];
}

export class HeroPreviewLinkDto {
  @ApiProperty({
    example:
      '/api/storefront/hero/preview/0b6c…?source=DRAFT&expires=1765300000&token=…',
    description: 'The public preview path, on this API',
  })
  path!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example:
      'https://shop.example.com/hero-preview/0b6c…?source=DRAFT&expires=1765300000&token=…',
    description:
      'The page to share: it reads id, source, expires and token from its address and calls path. null until the server has HERO_PREVIEW_URL',
  })
  url!: string | null;
  @ApiProperty({ enum: ['DRAFT', 'PUBLISHED'] }) source!: 'DRAFT' | 'PUBLISHED';
  @ApiProperty() expires!: number;
  @ApiProperty() token!: string;
  @ApiProperty() expiresAt!: Date;
}

export class PublicHeroCampaignDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty(SCHEMA_VERSION) schemaVersion!: number;
  @ApiProperty({ ...CONTENT, description: 'The published content' })
  content!: Record<string, unknown>;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  publishedAt!: Date | null;
  @ApiProperty({ type: HeroScheduleDto }) schedule!: HeroScheduleDto;
}

export class PublicHeroExperimentDto {
  @ApiProperty() id!: string;
  @ApiProperty({
    description:
      'Share of visitors who get A, in %: keep each visitor on one arm with a cookie',
  })
  splitA!: number;
  @ApiProperty({ type: PublicHeroCampaignDto }) a!: PublicHeroCampaignDto;
  @ApiProperty({ type: PublicHeroCampaignDto }) b!: PublicHeroCampaignDto;
}

export class PublicHeroDto {
  @ApiProperty({
    type: PublicHeroExperimentDto,
    nullable: true,
    description: 'A running A/B test: show a or b by the visitor’s bucket',
  })
  experiment!: PublicHeroExperimentDto | null;

  @ApiProperty({
    type: PublicHeroCampaignDto,
    nullable: true,
    description:
      'Without an A/B test: the live campaign, or null (show nothing, or the old sliders)',
  })
  campaign!: PublicHeroCampaignDto | null;
}

export class HeroEventsResultDto {
  @ApiProperty({ description: 'Events counted' }) accepted!: number;
  @ApiProperty({
    description: 'Events for campaigns that do not exist, not counted',
  })
  ignored!: number;
}
