import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { JobHistoryType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';

/** Trims strings; an empty string becomes null, which clears the field. */
const trimToNull = ({ value }: { value: unknown }) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
};

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export const BLOOD_GROUPS = [
  'A+',
  'A-',
  'B+',
  'B-',
  'O+',
  'O-',
  'AB+',
  'AB-',
] as const;

const NULLABLE_TEXT = { type: String, nullable: true } as const;

// ---------------------------------------------------------------- personal

/**
 * Personal details. Send only the fields to change; null (or an empty
 * string) clears one. NID and TIN need employees:read_sensitive.
 */
export class UpdateEmployeePersonalDto {
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: '1994-05-20',
    description: 'YYYY-MM-DD',
  })
  @Transform(trimToNull)
  @IsOptional()
  @Matches(DAY, { message: 'dateOfBirth must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'dateOfBirth must be a real date' })
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Dhaka' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  placeOfBirth?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Married' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  maritalStatus?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Islam' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  religion?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    enum: BLOOD_GROUPS,
    example: 'B+',
  })
  @Transform(({ value }) => {
    const v = trimToNull({ value });
    return typeof v === 'string' ? v.toUpperCase() : v;
  })
  @IsOptional()
  @IsIn(BLOOD_GROUPS)
  bloodGroup?: string | null;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: '1990123456789',
    description: 'National ID number. Needs employees:read_sensitive.',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  nidNo?: string | null;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: '123456789012',
    description: 'Tax ID number. Needs employees:read_sensitive.',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tinNo?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Senior' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  jobLevel?: string | null;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: 'BD',
    description: 'Country of the phone number, as an ISO code',
  })
  @Transform(({ value }) => {
    const v = trimToNull({ value });
    return typeof v === 'string' ? v.toUpperCase() : v;
  })
  @IsOptional()
  @Matches(/^[A-Z]{2}$/, { message: 'phoneCountry must be a 2-letter code' })
  phoneCountry?: string | null;
}

export class EmployeePersonalDto {
  @ApiPropertyOptional(NULLABLE_TEXT) dateOfBirth!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) placeOfBirth!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) maritalStatus!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) religion!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) bloodGroup!: string | null;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    description: 'null without employees:read_sensitive',
  })
  nidNo!: string | null;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    description: 'null without employees:read_sensitive',
  })
  tinNo!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) jobLevel!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) phoneCountry!: string | null;
  @ApiProperty({
    description:
      'True when NID and TIN are left out because you lack employees:read_sensitive',
  })
  sensitiveHidden!: boolean;
}

// --------------------------------------------------------------- addresses

export class AddressDto {
  @ApiProperty({ example: 'House 12, Road 5, Block C' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  address!: string;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: 'Block C',
    description: 'Area or post office',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  area?: string | null;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: 'Gulshan',
    description: 'Thana / upazila',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  thana?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Dhaka' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  district?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Bangladesh' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  country?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: '1212' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postalCode?: string | null;
}

/** Send one or both; null removes that address, leaving one out keeps it. */
export class UpdateEmployeeAddressesDto {
  @ApiPropertyOptional({
    type: AddressDto,
    nullable: true,
    description: 'Where they live now',
  })
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @ValidateNested()
  @Type(() => AddressDto)
  present?: AddressDto | null;

  @ApiPropertyOptional({ type: AddressDto, nullable: true })
  @ValidateIf((_o, value) => value !== undefined && value !== null)
  @ValidateNested()
  @Type(() => AddressDto)
  permanent?: AddressDto | null;
}

export class EmployeeAddressesDto {
  @ApiPropertyOptional({ type: AddressDto, nullable: true })
  present!: AddressDto | null;
  @ApiPropertyOptional({ type: AddressDto, nullable: true })
  permanent!: AddressDto | null;
}

// ------------------------------------------------------ emergency contacts

export class CreateEmergencyContactDto {
  @ApiProperty({ example: 'Karim Uddin' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'Brother' })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  relation?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: '+8801812345678' })
  @Transform(trimToNull)
  @IsOptional()
  @Matches(/^\+?[0-9 ()-]{6,20}$/, { message: 'phone must be a phone number' })
  phone?: string | null;

  @ApiPropertyOptional({ ...NULLABLE_TEXT, example: 'karim@example.com' })
  @Transform(({ value }) => {
    const v = trimToNull({ value });
    return typeof v === 'string' ? v.toLowerCase() : v;
  })
  @IsOptional()
  @IsEmail()
  @MaxLength(254)
  email?: string | null;
}

export class UpdateEmergencyContactDto extends PartialType(
  CreateEmergencyContactDto,
  UPDATE_DTO_OPTIONS,
) {}

export class EmergencyContactDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional(NULLABLE_TEXT) relation!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) phone!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) email!: string | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

// --------------------------------------------------------------- documents

export class UploadEmployeeDocumentDto {
  @ApiProperty({
    example: 'NID copy',
    description: 'What the document is; every file in the upload gets it',
  })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;
}

class PersonRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class EmployeeDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'NID copy' }) name!: string;
  @ApiProperty({ description: 'The stored file' }) fileId!: string;
  @ApiProperty({ example: 'nid-front.pdf' }) fileName!: string;
  @ApiProperty({ example: 'application/pdf' }) mimeType!: string;
  @ApiProperty({ example: 182034, description: 'Bytes' }) size!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Temporary download link (valid 1 hour); the browser saves the file under fileName. Null while the file waits for the malware scan.',
  })
  url!: string | null;
  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'Who uploaded it; null if their account was removed',
  })
  addedBy!: PersonRefDto | null;
  @ApiProperty() createdAt!: Date;
}

// ------------------------------------------------------------- job history

export class AddJobChangeDto {
  @ApiProperty({ enum: JobHistoryType, enumName: 'JobHistoryType' })
  @IsEnum(JobHistoryType)
  type!: JobHistoryType;

  @ApiPropertyOptional({
    description:
      'For DEPARTMENT, DESIGNATION and STATUS: the department, designation or employee status ID',
  })
  @ValidateIf((o: AddJobChangeDto) => o.type !== JobHistoryType.SALARY)
  @IsUUID()
  refId?: string;

  @ApiPropertyOptional({
    example: '30000.00',
    description:
      'For SALARY: the new monthly salary, up to 2 decimals, as a string (a number is accepted). Needs salaries:write.',
  })
  @ValidateIf((o: AddJobChangeDto) => o.type === JobHistoryType.SALARY)
  @Transform(({ value }) =>
    typeof value === 'number' ? String(value) : trim({ value }),
  )
  @IsString()
  @Matches(/^\d{1,11}(\.\d{1,2})?$/, {
    message: 'amount must be a non-negative amount with up to 2 decimals',
  })
  amount?: string;

  @ApiPropertyOptional({
    example: '2026-11-01',
    description:
      "YYYY-MM-DD, default today. May be back-dated, but not before the joining date or the current value's start, and not in the future. The same day as the current value's start corrects that value.",
  })
  @IsOptionalNotNull()
  @Matches(DAY, { message: 'startDate must be YYYY-MM-DD' })
  @IsISO8601({ strict: true }, { message: 'startDate must be a real date' })
  startDate?: string;

  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    maxLength: 1000,
    example: 'Yearly review',
    description: 'Why it changed',
  })
  @Transform(trimToNull)
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  remarks?: string | null;
}

export class JobHistoryEntryDto {
  @ApiProperty() id!: string;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    description: 'Department, designation or status ID; null for salaries',
  })
  refId!: string | null;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    description:
      'Its name today (the name it had, if it was deleted); null for salaries',
  })
  name!: string | null;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    example: '25000.00',
    description: 'Salaries only',
  })
  amount!: string | null;
  @ApiProperty({ example: '2026-01-15' }) startDate!: string;
  @ApiPropertyOptional({
    ...NULLABLE_TEXT,
    description: 'Last day; null for the current value',
  })
  endDate!: string | null;
  @ApiPropertyOptional(NULLABLE_TEXT) remarks!: string | null;
  @ApiProperty() isCurrent!: boolean;
  @ApiPropertyOptional({
    type: PersonRefDto,
    nullable: true,
    description: 'Who recorded it; null for migrated rows',
  })
  recordedBy!: PersonRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class JobHistoryDto {
  @ApiProperty({ type: [JobHistoryEntryDto] })
  departments!: JobHistoryEntryDto[];
  @ApiProperty({ type: [JobHistoryEntryDto] })
  designations!: JobHistoryEntryDto[];
  @ApiProperty({ type: [JobHistoryEntryDto] })
  statuses!: JobHistoryEntryDto[];
  @ApiPropertyOptional({
    type: [JobHistoryEntryDto],
    nullable: true,
    description: 'null without salaries:read',
  })
  salaries!: JobHistoryEntryDto[] | null;
}
