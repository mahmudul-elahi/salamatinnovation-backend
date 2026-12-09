import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { AssetAction, AssetCondition, AssetStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { IsMoney, IsPercent } from '../../common/validation/money.js';
import {
  IsOptionalNotNull,
  UPDATE_DTO_OPTIONS,
} from '../../common/validation/optional-not-null.js';
import { IsDay, UserRefDto } from '../accounting/dto/common.dto.js';
import { AttendanceEmployeeDto } from '../attendance/dto/attendance.dto.js';
import { toNote } from '../finance/dto/money-entry.dto.js';

const TEXT = { type: String, nullable: true } as const;
const STATUS = { enum: AssetStatus, enumName: 'AssetStatus' } as const;
const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateAssetCategoryDto {
  @ApiProperty({ example: 'Laptops', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: 'LAP-', description: 'Starts the asset codes' })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @Matches(/^[A-Z0-9][A-Z0-9-]{0,9}$/, {
    message: 'prefix must be 1 to 10 letters, digits or dashes',
  })
  prefix!: string;

  @ApiPropertyOptional({
    example: '20.00',
    description: 'Percent of the cost lost a year; 0: use the lifespan',
  })
  @IsOptionalNotNull()
  @IsPercent()
  depreciationRate?: string;

  @ApiPropertyOptional({ type: Number, nullable: true, example: 36 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1200)
  lifespanMonths?: number | null;

  @ApiPropertyOptional({ default: true })
  @IsOptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateAssetCategoryDto extends PartialType(
  CreateAssetCategoryDto,
  UPDATE_DTO_OPTIONS,
) {}

export class AssetCategoryDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() prefix!: string;
  @ApiProperty({ example: '20.00' }) depreciationRate!: string;
  @ApiProperty({ type: Number, nullable: true }) lifespanMonths!: number | null;
  @ApiProperty() isActive!: boolean;
  @ApiProperty() assetCount!: number;
}

export class AssetCategoryListDto {
  @ApiProperty({ type: [AssetCategoryDto] }) items!: AssetCategoryDto[];
}

export class CreateAssetDto {
  @ApiProperty()
  @IsUUID()
  categoryId!: string;

  @ApiPropertyOptional({
    example: 'LAP-0001',
    description: 'Default the next one of the category',
  })
  @IsOptionalNotNull()
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  code?: string;

  @ApiProperty({ example: 'ThinkPad T14', maxLength: 191 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(191)
  name!: string;

  @ApiPropertyOptional(TEXT)
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(191)
  serial?: string | null;

  @ApiPropertyOptional({ ...TEXT, example: '2026-01-15' })
  @IsOptional()
  @IsDay('purchaseDate')
  purchaseDate?: string | null;

  @ApiPropertyOptional({ ...TEXT, example: '95000.00' })
  @IsOptional()
  @IsMoney()
  purchaseCost?: string | null;

  @ApiPropertyOptional({ ...TEXT, example: '2027-01-15' })
  @IsOptional()
  @IsDay('warrantyUntil')
  warrantyUntil?: string | null;

  @ApiPropertyOptional(TEXT)
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(191)
  location?: string | null;

  @ApiPropertyOptional(TEXT)
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class UpdateAssetDto extends PartialType(
  CreateAssetDto,
  UPDATE_DTO_OPTIONS,
) {}

export class AssetMoveInputDto {
  @ApiPropertyOptional({ example: '2026-12-08', description: 'Default today' })
  @IsOptionalNotNull()
  @IsDay('date')
  date?: string;

  @ApiPropertyOptional(TEXT)
  @IsOptional()
  @Transform(toNote)
  @IsString()
  @MaxLength(1000)
  note?: string | null;
}

export class AssignAssetDto extends AssetMoveInputDto {
  @ApiProperty()
  @IsUUID()
  employeeId!: string;
}

export class ReturnAssetDto extends AssetMoveInputDto {
  @ApiProperty({
    enum: AssetCondition,
    enumName: 'AssetCondition',
    description:
      'GOOD makes it available, NEEDS_REPAIR and DAMAGED send it to maintenance, LOST retires it',
  })
  @IsEnum(AssetCondition)
  condition!: AssetCondition;
}

export class RepairAssetDto extends AssetMoveInputDto {
  @ApiPropertyOptional({ ...TEXT, example: '1500.00' })
  @IsOptional()
  @IsMoney()
  cost?: string | null;

  @ApiPropertyOptional({
    default: true,
    description: 'false: it stays in maintenance',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  finished?: boolean;
}

export class AssetQueryDto extends PaginationDto {
  @ApiPropertyOptional(STATUS)
  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @ApiPropertyOptional({ description: 'What this employee has now' })
  @IsOptional()
  @IsUUID()
  holderId?: string;
}

class AssetCategoryRefDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class OwnAssetDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'LAP-0001' }) code!: string;
  @ApiProperty() name!: string;
  @ApiProperty(TEXT) serial!: string | null;
  @ApiProperty({ type: AssetCategoryRefDto }) category!: AssetCategoryRefDto;
}

export class OwnAssetListDto {
  @ApiProperty({ type: [OwnAssetDto] }) items!: OwnAssetDto[];
}

export class AssetDto extends OwnAssetDto {
  @ApiProperty(STATUS) status!: AssetStatus;
  @ApiProperty({ type: AttendanceEmployeeDto, nullable: true })
  holder!: AttendanceEmployeeDto | null;
  @ApiProperty(TEXT) purchaseDate!: string | null;
  @ApiProperty(TEXT) purchaseCost!: string | null;
  @ApiProperty({ ...TEXT, description: 'After depreciation; 0 once retired' })
  currentValue!: string | null;
  @ApiProperty(TEXT) warrantyUntil!: string | null;
  @ApiProperty(TEXT) location!: string | null;
  @ApiProperty(TEXT) note!: string | null;
  @ApiProperty() createdAt!: Date;
}

export class AssetListDto {
  @ApiProperty({ type: [AssetDto] }) items!: AssetDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class AssetMoveDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: AssetAction, enumName: 'AssetAction' })
  action!: AssetAction;
  @ApiProperty({ example: '2026-12-08' }) date!: string;
  @ApiProperty({ type: AttendanceEmployeeDto, nullable: true })
  employee!: AttendanceEmployeeDto | null;
  @ApiProperty({
    enum: AssetCondition,
    enumName: 'AssetCondition',
    nullable: true,
  })
  condition!: AssetCondition | null;
  @ApiProperty(TEXT) cost!: string | null;
  @ApiProperty(TEXT) note!: string | null;
  @ApiProperty({ type: UserRefDto, nullable: true })
  createdBy!: UserRefDto | null;
  @ApiProperty() createdAt!: Date;
}

export class AssetHistoryDto {
  @ApiProperty({ type: AssetDto }) asset!: AssetDto;
  @ApiProperty({ type: [AssetMoveDto], description: 'Newest first' })
  items!: AssetMoveDto[];
}

export class AssetSummaryDto {
  @ApiProperty() available!: number;
  @ApiProperty() assigned!: number;
  @ApiProperty() maintenance!: number;
  @ApiProperty() retired!: number;
  @ApiProperty({ example: '250000.00', description: 'Without retired assets' })
  purchaseCost!: string;
  @ApiProperty({ example: '180000.00' }) currentValue!: string;
}
