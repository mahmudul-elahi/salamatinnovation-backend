import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { PaymentMethodType } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

export class CreatePaymentMethodDto {
  @ApiProperty({ example: 'bKash 01711-000000' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ enum: PaymentMethodType, enumName: 'PaymentMethodType' })
  @IsEnum(PaymentMethodType)
  type!: PaymentMethodType;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: '01711000000',
    description: 'Account or wallet number shown on receipts',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(100)
  accountNo?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'The director (owner) whose money this is (GET /lookups/directors); null for the business’s own',
  })
  @IsOptional()
  @IsUUID()
  directorId?: string | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [String],
    description: 'Branches it can be used in; empty or left out: every branch',
  })
  @IsOptionalNotNull()
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  branchIds?: string[];
}

/** Send only what changes; branchIds replaces the list. */
export class UpdatePaymentMethodDto extends PartialType(
  CreatePaymentMethodDto,
  UPDATE_DTO_OPTIONS,
) {}

export const PAYMENT_METHOD_SORT_FIELDS = [
  'name',
  'type',
  'createdAt',
] as const;

export class PaymentMethodListQueryDto extends PaginationDto {
  @ApiPropertyOptional({
    enum: PAYMENT_METHOD_SORT_FIELDS,
    description: 'Default: cash first, then by name',
  })
  @IsOptional()
  @IsIn(PAYMENT_METHOD_SORT_FIELDS)
  override sortBy?: (typeof PAYMENT_METHOD_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    enum: PaymentMethodType,
    enumName: 'PaymentMethodType',
  })
  @IsOptional()
  @IsEnum(PaymentMethodType)
  type?: PaymentMethodType;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({ description: 'Owned by this director' })
  @IsOptional()
  @IsUUID()
  directorId?: string;

  @ApiPropertyOptional({
    description: 'Usable in this branch (its own list, or every branch)',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;
}

class RefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

class BranchRefDto extends RefDto {
  @ApiProperty({ example: 'GUL-01' }) code!: string;
}

export class PaymentMethodDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: PaymentMethodType, enumName: 'PaymentMethodType' })
  type!: PaymentMethodType;
  @ApiPropertyOptional({ type: String, nullable: true })
  accountNo!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    format: 'uri',
    description: 'Link to the logo (public), null when none',
  })
  logoUrl!: string | null;
  @ApiPropertyOptional({ type: RefDto, nullable: true })
  director!: RefDto | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty({
    type: [BranchRefDto],
    description: 'Where it can be used; empty: every branch',
  })
  branches!: BranchRefDto[];
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PaymentMethodListDto implements PaginatedResult<PaymentMethodDto> {
  @ApiProperty({ type: [PaymentMethodDto] }) items!: PaymentMethodDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
