import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';

// Departments and designations have the same shape: a unique name and an
// optional description. These DTOs serve both.

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateOrgUnitDto {
  @ApiProperty({ example: 'Sales' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiPropertyOptional({ example: 'Front-of-store sales staff' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;
}

export class UpdateOrgUnitDto extends PartialType(
  CreateOrgUnitDto,
  UPDATE_DTO_OPTIONS,
) {}

export const ORG_UNIT_SORT_FIELDS = ['name', 'createdAt'] as const;

export class OrgUnitListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: ORG_UNIT_SORT_FIELDS, default: 'name' })
  @IsOptional()
  @IsIn(ORG_UNIT_SORT_FIELDS)
  override sortBy?: (typeof ORG_UNIT_SORT_FIELDS)[number] = undefined;
}

export class OrgUnitDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Sales' }) name!: string;
  @ApiPropertyOptional({ type: String, nullable: true })
  description!: string | null;
  @ApiProperty({ description: 'Employees (not deleted) assigned to it' })
  employeeCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class OrgUnitListDto implements PaginatedResult<OrgUnitDto> {
  @ApiProperty({ type: [OrgUnitDto] }) items!: OrgUnitDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
