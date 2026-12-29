import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { BranchType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsTimeZone,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  UPDATE_DTO_OPTIONS,
  IsOptionalNotNull,
} from '../../../common/validation/optional-not-null.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Lower-case letters and digits in dash-separated words: "tekzo", "gul-01". */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class CreateBranchDto {
  @ApiProperty({
    example: 'GUL-01',
    description: 'Unique code; stored in upper case',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z0-9][A-Z0-9-]{1,19}$/, {
    message:
      'code must be 2-20 characters: letters, digits and dashes, starting with a letter or digit',
  })
  code!: string;

  @ApiPropertyOptional({
    enum: BranchType,
    enumName: 'BranchType',
    default: BranchType.STORE,
    description:
      'STORE: a shop with a counter; WAREHOUSE: holds stock only; ONLINE: an online store (storefront website)',
  })
  @IsOptionalNotNull()
  @IsEnum(BranchType)
  type?: BranchType;

  @ApiPropertyOptional({
    example: 'tekzo',
    description:
      'Unique name in URLs: lower-case letters, digits and dashes. Online stores use it for their pages and content (SEO, policies). Defaults to the code in lower case.',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsOptionalNotNull()
  @MaxLength(50)
  @Matches(SLUG_PATTERN, {
    message:
      'slug must be lower-case letters and digits, in words joined by single dashes',
  })
  slug?: string;

  @ApiProperty({ example: 'Gulshan Branch' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ example: 'House 12, Road 45, Gulshan-2, Dhaka 1212' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  address?: string;

  @ApiPropertyOptional({ example: '+8801700000101' })
  @Transform(trim)
  @IsOptional()
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'phone must be a phone number' })
  phone?: string;

  @ApiPropertyOptional({ example: 'gulshan@salamatinnovation.com' })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string;

  @ApiProperty({ example: 'Asia/Dhaka', description: 'IANA time zone' })
  @IsTimeZone()
  timezone!: string;
}

export class UpdateBranchDto extends PartialType(
  CreateBranchDto,
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    description:
      'Deactivated branches cannot be selected or assigned; their records are kept.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class BranchSummaryDto {
  @ApiProperty()
  id!: string;

  @ApiProperty({ example: 'GUL-01' })
  code!: string;

  @ApiProperty({ example: 'Gulshan Branch' })
  name!: string;
}

export const BRANCH_SORT_FIELDS = ['code', 'name', 'createdAt'] as const;

export class BranchListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: BRANCH_SORT_FIELDS, default: 'code' })
  @IsOptional()
  @IsIn(BRANCH_SORT_FIELDS)
  override sortBy?: (typeof BRANCH_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({ enum: BranchType, enumName: 'BranchType' })
  @IsOptional()
  @IsEnum(BranchType)
  type?: BranchType;

  @ApiPropertyOptional({
    description: 'true: active branches only; false: deactivated only',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class BranchDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'GUL-01' }) code!: string;
  @ApiProperty({ enum: BranchType, enumName: 'BranchType' }) type!: BranchType;
  @ApiProperty({ example: 'gul-01' }) slug!: string;
  @ApiProperty({ example: 'Gulshan Branch' }) name!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) address!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) phone!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({ example: 'Asia/Dhaka' }) timezone!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Public link; set with PUT /branches/{id}/logo',
  })
  logoUrl!: string | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class BranchListDto implements PaginatedResult<BranchDto> {
  @ApiProperty({ type: [BranchDto] }) items!: BranchDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
