import {
  ApiProperty,
  ApiPropertyOptional,
  PartialType,
  PickType,
} from '@nestjs/swagger';
import { Gender, Weekday } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsISO8601,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { BranchSummaryDto } from '../../branches/dto/branch.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { WorkShiftRefDto } from './work-shift.dto.js';
import {
  UPDATE_DTO_OPTIONS,
  IsOptionalNotNull,
} from '../../../common/validation/optional-not-null.js';
import {
  FormArray,
  FormBoolean,
  FormNullableArray,
  FormNullable,
} from '../../../common/validation/form-data.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateEmployeeDto {
  @ApiProperty({ example: 'Rahim Uddin' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({
    example: 'rahim@salamatinnovation.com',
    description:
      'Their sign-in email. A link to set their password is sent here.',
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
    description: 'null, or an empty form field, clears it',
  })
  @FormNullable()
  @IsOptional()
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'phone must be a phone number' })
  phone?: string | null;

  @ApiProperty({ enum: Gender, enumName: 'Gender' })
  @IsEnum(Gender)
  gender!: Gender;

  @ApiProperty({ description: 'Designation ID from GET /designations' })
  @IsUUID()
  designationId!: string;

  @ApiProperty({ description: 'Department ID from GET /departments' })
  @IsUUID()
  departmentId!: string;

  @ApiProperty({
    description: 'Employee status ID from GET /employee-statuses',
  })
  @IsUUID()
  statusId!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Work shift ID from GET /work-shifts. Optional; null (or an empty form field) clears it.',
  })
  @FormNullable()
  @IsOptional()
  @IsUUID()
  workShiftId?: string | null;

  @ApiPropertyOptional({
    enum: Weekday,
    enumName: 'Weekday',
    isArray: true,
    nullable: true,
    example: ['MONDAY'],
    description:
      'Their own weekly days off, in place of those of the shift; [] for none. null (or an empty form field): the days off of the shift.',
  })
  @FormNullableArray()
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(Weekday, { each: true })
  weekendDays?: Weekday[] | null;

  @ApiPropertyOptional({
    example: '2026-12-01',
    description:
      'The first day weekendDays counts, YYYY-MM-DD: from the joining date to today. Default: today, for a new employee the joining date. What was set for later days is replaced.',
  })
  @IsOptionalNotNull()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, {
    message: 'weekendDaysFrom must be YYYY-MM-DD',
  })
  @IsISO8601(
    { strict: true },
    { message: 'weekendDaysFrom must be a real date' },
  )
  weekendDaysFrom?: string;

  @ApiPropertyOptional({
    default: true,
    description:
      'Account status. false (Inactive) blocks sign-in at once and signs them out everywhere; the employee stays in lists.',
  })
  @FormBoolean()
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiProperty({ example: '2026-01-15', description: 'YYYY-MM-DD' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'joiningDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'joiningDate must be a real date' })
  joiningDate!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '25000.00',
    description:
      'Monthly base salary, up to 2 decimal places, as a string (a number is accepted) to avoid floating-point rounding. Needs salaries:write; leave it out otherwise and someone with that permission sets it later. null clears it in JSON; an empty form field is ignored, because the field is hidden from people without salaries:read.',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (typeof value === 'number') return String(value);
    if (typeof value === 'string' && value.trim() === '') return undefined;
    return typeof value === 'string' ? value.trim() : value;
  })
  @IsString()
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, {
    message: 'salary must be a non-negative amount with up to 2 decimals',
  })
  salary?: string | null;

  @ApiProperty({ description: 'Role ID from GET /roles' })
  @IsUUID()
  roleId!: string;

  @ApiPropertyOptional({
    type: [String],
    default: [],
    description:
      'Assigned shops (branches). You can only use branches you have access to, and unless you work in every branch, at least one must be yours. In form-data: repeat the field, use branchIds[], or send a JSON array.',
  })
  @FormArray()
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(50)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds?: string[];
}

/**
 * Every field is optional. `branchIds` replaces the employee's branches, but
 * branches outside your own access are kept. On your own record only name,
 * email, phone, gender and the photo can be changed.
 */
export class UpdateEmployeeDto extends PartialType(
  CreateEmployeeDto,
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({
    description:
      'true removes the profile photo. To replace it, send a new "photo" file instead.',
  })
  @FormBoolean()
  @IsOptionalNotNull()
  @IsBoolean()
  removePhoto?: boolean;
}

/**
 * The HR profile for an existing account (POST /users/:id/employee): the
 * account keeps its name, email, role and branches.
 */
export class MakeEmployeeDto extends PickType(CreateEmployeeDto, [
  'gender',
  'designationId',
  'departmentId',
  'statusId',
  'workShiftId',
  'weekendDays',
  'weekendDaysFrom',
  'joiningDate',
  'salary',
] as const) {}

export const EMPLOYEE_SORT_FIELDS = [
  'name',
  'joiningDate',
  'createdAt',
] as const;

export class EmployeeListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: EMPLOYEE_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(EMPLOYEE_SORT_FIELDS)
  override sortBy?: (typeof EMPLOYEE_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  designationId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  roleId?: string;

  @ApiPropertyOptional({ description: 'Employee status ID' })
  @IsOptional()
  @IsUUID()
  statusId?: string;

  @ApiPropertyOptional({ description: 'Work shift ID' })
  @IsOptional()
  @IsUUID()
  workShiftId?: string;

  @ApiPropertyOptional({
    description: 'Account status: true active, false inactive',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ enum: Gender, enumName: 'Gender' })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender;

  @ApiPropertyOptional({
    default: false,
    description: 'true lists deleted employees instead (to restore one)',
  })
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  deleted?: boolean;
}

class NamedRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class StatusRefDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Probation' }) label!: string;
  @ApiProperty({ example: 'PROBATION' }) code!: string;
}

export class EmployeeDto {
  @ApiProperty({ description: 'Also the ID of their user account' })
  id!: string;
  @ApiProperty({ example: 'EMP-0042', description: 'Assigned automatically' })
  code!: string;
  @ApiProperty({ example: 'Rahim Uddin' }) name!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Profile photo, 512x512 WebP: a temporary link (valid 1 hour) to use directly in an img tag; null without a photo',
  })
  photoUrl!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The same photo as a 128x128 WebP thumbnail, for lists; temporary link (valid 1 hour)',
  })
  photoThumbUrl!: string | null;
  @ApiProperty() email!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty({ enum: Gender, enumName: 'Gender' }) gender!: Gender;
  @ApiProperty({ type: StatusRefDto }) status!: StatusRefDto;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-06-01',
    description:
      'The day the current status started (job history); leave rules read it',
  })
  statusSince!: string | null;
  @ApiProperty({ example: '2026-01-15' }) joiningDate!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '25000.00',
    description: 'null when not set, or when you lack salaries:read',
  })
  salary!: string | null;
  @ApiProperty({ type: NamedRefDto }) designation!: NamedRefDto;
  @ApiProperty({ type: NamedRefDto }) department!: NamedRefDto;
  @ApiPropertyOptional({ type: WorkShiftRefDto, nullable: true })
  workShift!: WorkShiftRefDto | null;
  @ApiPropertyOptional({
    enum: Weekday,
    enumName: 'Weekday',
    isArray: true,
    nullable: true,
    example: ['MONDAY'],
    description:
      'Their own weekly days off, [] for none; null: the weekendDays of the shift',
  })
  weekendDays!: Weekday[] | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '2026-12-01',
    description:
      'Since when weekendDays is as it is; null when it was never set',
  })
  weekendDaysSince!: string | null;
  @ApiPropertyOptional({ type: NamedRefDto, nullable: true })
  role!: NamedRefDto | null;
  @ApiProperty({ type: [BranchSummaryDto] }) branches!: BranchSummaryDto[];
  @ApiProperty({ description: 'Account status: false while inactive' })
  isActive!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class EmployeeListDto implements PaginatedResult<EmployeeDto> {
  @ApiProperty({ type: [EmployeeDto] }) items!: EmployeeDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
