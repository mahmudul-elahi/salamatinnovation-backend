import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { UserKind } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import { BranchSummaryDto } from '../../branches/dto/branch.dto.js';

/** The kinds of account a person can have (API_CLIENT is made at /api-clients). */
const PERSON_KINDS = [UserKind.STAFF, UserKind.DIRECTOR];

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** Name, email, phone and title: what a person may change about themselves. */
export class AccountContactDto {
  @ApiProperty({ example: 'Shahidul Islam' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    example: 'shahidul@salamatinnovation.com',
    description: 'Their sign-in email',
  })
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '+8801712345678',
    description: 'null or an empty string clears it',
  })
  @Transform(trimToNull)
  @IsOptional()
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'phone must be a phone number' })
  phone?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Managing Director',
    description: 'Job title shown on the profile; null clears it',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  title?: string | null;
}

export class CreateUserAccountDto extends AccountContactDto {
  @ApiPropertyOptional({
    enum: [UserKind.STAFF, UserKind.DIRECTOR],
    enumName: 'PersonKind',
    default: UserKind.STAFF,
    description:
      'DIRECTOR for owners and investors (finance uses them), STAFF otherwise. Staff who need an HR profile are added with POST /employees, or made employees later with POST /users/:id/employee.',
  })
  @IsOptionalNotNull()
  @IsIn(PERSON_KINDS)
  kind?: UserKind;

  @ApiProperty({ description: 'Role ID from GET /roles' })
  @IsUUID()
  roleId!: string;

  @ApiPropertyOptional({
    type: [String],
    default: [],
    description:
      'Assigned branches. Only branches you have access to; unless you work in every branch, at least one must be yours.',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds?: string[];

  @ApiPropertyOptional({
    default: true,
    description:
      'false blocks sign-in at once and signs them out everywhere; no set-password link is sent while inactive.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

/**
 * Send only the fields to change. On an account with an employee profile
 * only `title` and `kind` change here; the rest through PATCH /employees/:id.
 */
export class UpdateUserAccountDto extends PartialType(
  CreateUserAccountDto,
  UPDATE_DTO_OPTIONS,
) {}

export const USER_SORT_FIELDS = ['name', 'createdAt'] as const;

export class UserListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: USER_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(USER_SORT_FIELDS)
  override sortBy?: (typeof USER_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({ enum: UserKind, enumName: 'UserKind' })
  @IsOptional()
  @IsEnum(UserKind)
  kind?: UserKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  roleId?: string;

  @ApiPropertyOptional({
    description: 'Account status: true active, false inactive',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'true: only accounts with an employee profile; false: only those without',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isEmployee?: boolean;

  @ApiPropertyOptional({
    default: false,
    description: 'true lists deleted accounts instead (to restore one)',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  deleted?: boolean;
}

class RoleRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class UserAccountDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() email!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) phone!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) title!: string | null;
  @ApiProperty({ enum: UserKind, enumName: 'UserKind' }) kind!: UserKind;
  @ApiProperty({ type: RoleRefDto }) role!: RoleRefDto;
  @ApiProperty({ type: [BranchSummaryDto] }) branches!: BranchSummaryDto[];
  @ApiProperty({ description: 'Account status: false while inactive' })
  isActive!: boolean;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'EMP-0042',
    description:
      'Employee code when the account has an employee profile (see GET /employees/:id with the same ID); null otherwise',
  })
  employeeCode!: string | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class UserAccountListDto implements PaginatedResult<UserAccountDto> {
  @ApiProperty({ type: [UserAccountDto] }) items!: UserAccountDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class AssignRoleMembersDto {
  @ApiProperty({
    type: [String],
    description:
      'Accounts (user IDs) that get this role in place of their current one',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  userIds!: string[];
}

export class AssignRoleMembersResultDto {
  @ApiProperty({
    example: 3,
    description:
      'Accounts whose role changed (those that had it already are left alone)',
  })
  updated!: number;
}
