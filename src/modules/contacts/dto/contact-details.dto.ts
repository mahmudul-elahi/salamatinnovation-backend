import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ContactDocumentKind } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { IsPhone } from '../../../common/validation/phone.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class UploadContactDocumentDto {
  @ApiProperty({ example: 'Price list December 2026' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional({
    enum: ContactDocumentKind,
    enumName: 'ContactDocumentKind',
    default: ContactDocumentKind.OTHER,
  })
  @IsOptionalNotNull()
  @IsEnum(ContactDocumentKind)
  kind?: ContactDocumentKind;
}

class AddedByDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class ContactDocumentDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ContactDocumentKind, enumName: 'ContactDocumentKind' })
  kind!: ContactDocumentKind;
  @ApiProperty() name!: string;
  @ApiProperty() fileName!: string;
  @ApiProperty() mimeType!: string;
  @ApiProperty() size!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Download link, valid an hour',
  })
  url!: string | null;
  @ApiProperty({ type: AddedByDto, nullable: true })
  addedBy!: AddedByDto | null;
  @ApiProperty() createdAt!: Date;
}

export class ContactAddressInputDto {
  @ApiPropertyOptional({ type: String, nullable: true, example: 'Office' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(50)
  label?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Who receives deliveries there',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  recipient?: string | null;

  @ApiPropertyOptional({ type: String, nullable: true, example: '01712345678' })
  @IsOptional()
  @IsPhone()
  phone?: string | null;

  @ApiProperty({ example: 'House 6D, Road 7B, Sector 4' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  street!: string;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  areaId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number | null;

  @ApiPropertyOptional({ type: Number, nullable: true })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  countryId?: number | null;

  @ApiPropertyOptional({ type: String, nullable: true })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(20)
  postcode?: string | null;

  @ApiPropertyOptional({
    description: 'Deliver here by default (the others stop being default)',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isDefault?: boolean;
}

export class UpdateContactAddressDto extends PartialType(
  ContactAddressInputDto,
  UPDATE_DTO_OPTIONS,
) {}

export class ContactAddressDto {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true }) label!: string | null;
  @ApiProperty({ type: String, nullable: true }) recipient!: string | null;
  @ApiProperty({ type: String, nullable: true }) phone!: string | null;
  @ApiProperty() street!: string;
  @ApiProperty({ type: Number, nullable: true }) areaId!: number | null;
  @ApiProperty({ type: Number, nullable: true }) districtId!: number | null;
  @ApiProperty({ type: Number, nullable: true }) countryId!: number | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
  @ApiProperty({ description: 'Street and picked parts as one line' })
  addressLine!: string;
  @ApiProperty() isDefault!: boolean;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}
