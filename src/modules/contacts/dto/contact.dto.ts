import {
  ApiProperty,
  ApiPropertyOptional,
  OmitType,
  PartialType,
} from '@nestjs/swagger';
import { ContactOrigin, ContactStatus, Gender } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumberString,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import {
  CUSTOMER_TYPES,
  type CustomerType,
} from '../../catalog/pricing/selling-price.js';
import { IsPhone } from '../../../common/validation/phone.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';
import {
  CONTACT_ROLES,
  CONTACT_TYPES,
  type ContactRole,
  type ContactType,
  CREATABLE_ORIGINS,
} from '../contact-types.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;
const lower = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim().toLowerCase() || null : value;
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class CreateContactDto {
  @ApiProperty({
    enum: CREATABLE_ORIGINS,
    description:
      'Where the contact is being created. Sets its first role and the type the frontend shows (ORDER_CONFIRMATION_ONLINE: online customer; PURCHASE, PEOPLE_SUPPLIER: supplier; the rest: offline customer). Never changes afterwards.',
  })
  @IsIn(CREATABLE_ORIGINS)
  origin!: (typeof CREATABLE_ORIGINS)[number];

  @ApiProperty({ example: 'Rahim Uddin' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Rahim Telecom',
    description: 'Required for suppliers',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  businessName?: string | null;

  @ApiProperty({
    example: '01712345678',
    description:
      'Any common form (01712345678, +8801712345678, 8801712345678); stored and returned as E.164. One contact per number: a number in use gives 409 PHONE_EXISTS with the existing contact.',
  })
  @IsPhone()
  phone!: string;

  @ApiPropertyOptional({ type: String, nullable: true, example: '01812345678' })
  @IsOptional()
  @IsPhone()
  secondaryPhone?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'rahim@example.com',
    description: 'Unique among contacts (409 EMAIL_EXISTS)',
  })
  @Transform(lower)
  @IsOptional()
  @IsEmail()
  @MaxLength(100)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Also sold us a used device (sell-device flow)',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isUsedSeller?: boolean;

  @ApiPropertyOptional({ enum: ContactStatus, enumName: 'ContactStatus' })
  @IsOptionalNotNull()
  @IsEnum(ContactStatus)
  status?: ContactStatus;

  @ApiPropertyOptional({ type: Number, nullable: true, minimum: 1, maximum: 5 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 2000 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  note?: string | null;

  @ApiPropertyOptional({
    enum: Gender,
    enumName: 'Gender',
    nullable: true,
    description: 'null clears it.',
  })
  @IsOptional()
  @IsEnum(Gender)
  gender?: Gender | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1990-04-21',
    format: 'date',
  })
  @IsOptional()
  @IsDateString({ strict: true })
  dateOfBirth?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'https://facebook.com/rahimtelecom',
  })
  @Transform(trim)
  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(255)
  platformUrl?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: 'WhatsApp' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  orderChannel?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  tradeLicenseNo?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Business TIN',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  tinNo?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Shop C-39/B, Mirpur 1',
    description:
      'The street as typed; area, district and country are picked. Required for suppliers.',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 19,
    description: 'See GET /lookups/countries. Suppliers default to Bangladesh.',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  countryId?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 1,
    description: 'See GET /lookups/districts; set from the area when left out',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 12,
    description: 'See GET /lookups/areas?districtId=',
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number | null;

  @ApiPropertyOptional({
    example: 'Dhaka',
    maxLength: 100,
    description:
      'Instead of districtId: the district by name, as GET /lookups/districts shows it (case and a "District" suffix ignored). 400 when no district has it.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  districtName?: string;

  @ApiPropertyOptional({
    example: 'Mirpur',
    maxLength: 150,
    description:
      'Instead of areaId: the area by name, looked for in the district (districtId or districtName) when given. 400 when none or several match.',
  })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  areaName?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '1216',
    description: "Defaults to the area's postcode in addresses",
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postcode?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '50000.00',
    description: 'Most a customer may owe; none when null',
  })
  @IsOptional()
  @IsNumberString()
  @MaxLength(20)
  creditLimit?: string | null;
}

export class UpdateContactDto extends PartialType(
  OmitType(CreateContactDto, ['origin'] as const),
  UPDATE_DTO_OPTIONS,
) {
  @ApiPropertyOptional({ description: 'Buys from us' })
  @IsOptionalNotNull()
  @IsBoolean()
  isCustomer?: boolean;

  @ApiPropertyOptional({
    description:
      'Sells to us (needs a business name and an address). Add it here when a customer turns out to be a supplier too.',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isSupplier?: boolean;
}

export const CONTACT_SORT_FIELDS = [
  'name',
  'createdAt',
  'rating',
  'updatedAt',
] as const;

export class ContactQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: CONTACT_SORT_FIELDS,
    description: 'Default: newest first',
  })
  @IsOptional()
  @IsIn(CONTACT_SORT_FIELDS)
  override sortBy?: (typeof CONTACT_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    enum: CONTACT_ROLES,
    description: 'Contacts with this role',
  })
  @IsOptional()
  @IsIn(CONTACT_ROLES)
  role?: ContactRole;

  @ApiPropertyOptional({
    enum: CONTACT_TYPES,
    isArray: true,
    description:
      "The People screen's type filter: one or more, comma-separated",
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsOptional()
  @IsArray()
  @IsIn(CONTACT_TYPES, { each: true })
  types?: ContactType[];

  @ApiPropertyOptional({ description: 'Storefront customers' })
  @Transform(toBoolean)
  @IsOptional()
  @IsBoolean()
  online?: boolean;

  @ApiPropertyOptional({ enum: ContactStatus, enumName: 'ContactStatus' })
  @IsOptional()
  @IsEnum(ContactStatus)
  status?: ContactStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number;

  @ApiPropertyOptional({ description: 'Suppliers serving this branch' })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    description: 'Deleted contacts instead (they can be restored)',
  })
  @Transform(toBoolean)
  @IsOptional()
  @IsBoolean()
  deleted?: boolean;
}

export class BulkDeleteContactsDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids!: string[];
}

export class ContactBranchesDto {
  @ApiProperty({
    type: [String],
    description: 'The branches this supplier serves (replaces the list)',
  })
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('all', { each: true })
  branchIds!: string[];
}

class PlaceDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
}

class AreaDto extends PlaceDto {
  @ApiProperty({ type: String, nullable: true }) thana!: string | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
}

class CountryDto extends PlaceDto {
  @ApiProperty({ example: 'BD' }) code!: string;
}

class ContactRolesDto {
  @ApiProperty() customer!: boolean;
  @ApiProperty() supplier!: boolean;
  @ApiProperty() usedSeller!: boolean;
  @ApiProperty() online!: boolean;
}

class NamedDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class BranchRefDto extends NamedDto {
  @ApiProperty() code!: string;
}

export class ContactPriceDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Price list December 2026.pdf' }) name!: string;
  @ApiProperty({ description: 'Download link, valid 1 hour' }) url!: string;
}

export class ContactDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) businessName!: string | null;
  @ApiProperty({ example: '+8801712345678' }) phone!: string;
  @ApiProperty({ type: String, nullable: true }) secondaryPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) email!: string | null;
  @ApiProperty({
    enum: CONTACT_TYPES,
    description: 'From where it was created; never changes',
  })
  type!: ContactType;
  @ApiProperty({ enum: ContactOrigin, enumName: 'ContactOrigin' })
  origin!: ContactOrigin;
  @ApiProperty({ type: ContactRolesDto }) roles!: ContactRolesDto;
  @ApiProperty({ enum: ContactStatus, enumName: 'ContactStatus' })
  status!: ContactStatus;
  @ApiProperty({ type: Number, nullable: true }) rating!: number | null;
  @ApiProperty({ type: String, nullable: true }) note!: string | null;
  @ApiProperty({ enum: Gender, enumName: 'Gender', nullable: true })
  gender!: Gender | null;
  @ApiProperty({ type: String, nullable: true, format: 'date' })
  dateOfBirth!: string | null;
  @ApiProperty({ type: String, nullable: true }) platformUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) orderChannel!: string | null;
  @ApiProperty({ type: String, nullable: true }) tradeLicenseNo!: string | null;
  @ApiProperty({ type: String, nullable: true }) tinNo!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'The street' })
  address!: string | null;
  @ApiProperty({ type: CountryDto, nullable: true })
  country!: CountryDto | null;
  @ApiProperty({ type: PlaceDto, nullable: true }) district!: PlaceDto | null;
  @ApiProperty({ type: AreaDto, nullable: true }) area!: AreaDto | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
  @ApiProperty({
    example: 'Shop C-39/B, Mirpur 1, Mirpur Model, Dhaka, 1216, Bangladesh',
    description: 'Street and picked parts as one line',
  })
  addressLine!: string;
  @ApiProperty({ type: String, nullable: true }) photoUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) photoThumbUrl!: string | null;
  @ApiProperty({ type: String, nullable: true }) logoUrl!: string | null;
  @ApiProperty({
    enum: CUSTOMER_TYPES,
    enumName: 'CustomerType',
    description:
      'The price a sale to them uses when a line has no unitPrice: DEALER or B2B when an active partner of that type has this phone as primary phone, else RETAIL. Set by the partner record, not here.',
  })
  priceType!: CustomerType;
  @ApiProperty({
    type: ContactPriceDocumentDto,
    nullable: true,
    description:
      'The newest PRICE_LIST document. PUT /contacts/{id}/price-document replaces it.',
  })
  priceDocument!: ContactPriceDocumentDto | null;
  @ApiProperty({ type: String, nullable: true, example: '50000.0000' })
  creditLimit!: string | null;
  @ApiProperty({
    type: [BranchRefDto],
    description: 'Branches a supplier serves',
  })
  branches!: BranchRefDto[];
  @ApiProperty({ type: NamedDto, nullable: true }) createdBy!: NamedDto | null;
  @ApiProperty({ type: Date, nullable: true }) deletedAt!: Date | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class ContactDetailDto extends ContactDto {
  @ApiProperty({
    description:
      "What invoices print: the contact's own address, else its default saved address, else the latest one; empty when none",
  })
  invoiceAddress!: string;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Whether they confirmed this email with their online account. false when they have not, or no online account of theirs uses it; null when the contact has no email',
  })
  isEmailVerified!: boolean | null;
}

export class ContactListDto {
  @ApiProperty({ type: [ContactDto] }) items!: ContactDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class PhoneLookupDto {
  @ApiProperty({ enum: ['matched', 'not_found', 'invalid'] })
  status!: 'matched' | 'not_found' | 'invalid';
  @ApiProperty({ type: String, nullable: true, example: '+8801712345678' })
  normalizedPhone!: string | null;
  @ApiProperty({ type: ContactDto, nullable: true })
  contact!: ContactDto | null;
}
