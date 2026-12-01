import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';

export class CreateEmployeeStatusDto {
  @ApiProperty({ example: 'Probation', description: 'Shown in the UI' })
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  label!: string;

  @ApiProperty({
    example: 'PROBATION',
    description:
      'Unique key for reports and integrations. Stored in upper case with spaces and dashes turned into underscores: "on leave" becomes ON_LEAVE.',
  })
  @Transform(({ value }) =>
    typeof value === 'string'
      ? value
          .trim()
          .toUpperCase()
          .replace(/[\s-]+/g, '_')
      : value,
  )
  @IsString()
  @Matches(/^[A-Z][A-Z0-9_]{1,29}$/, {
    message:
      'code must be 2-30 characters: letters, digits and underscores, starting with a letter',
  })
  code!: string;
}

export class UpdateEmployeeStatusDto extends PartialType(
  CreateEmployeeStatusDto,
  UPDATE_DTO_OPTIONS,
) {}

export const EMPLOYEE_STATUS_SORT_FIELDS = [
  'label',
  'code',
  'createdAt',
] as const;

export class EmployeeStatusListQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: EMPLOYEE_STATUS_SORT_FIELDS, default: 'label' })
  @IsOptional()
  @IsIn(EMPLOYEE_STATUS_SORT_FIELDS)
  override sortBy?: (typeof EMPLOYEE_STATUS_SORT_FIELDS)[number] = undefined;
}

export class EmployeeStatusDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Probation' }) label!: string;
  @ApiProperty({ example: 'PROBATION' }) code!: string;
  @ApiProperty({ description: 'Employees (not deleted) with this status' })
  employeeCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class EmployeeStatusListDto implements PaginatedResult<EmployeeStatusDto> {
  @ApiProperty({ type: [EmployeeStatusDto] }) items!: EmployeeStatusDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
