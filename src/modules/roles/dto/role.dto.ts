import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import {
  PERMISSIONS,
  type Permission,
} from '../../../common/constants/permissions.constants.js';
import { UPDATE_DTO_OPTIONS } from '../../../common/validation/optional-not-null.js';

const PERMISSION_NAMES = PERMISSIONS.map((p) => p.name);

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class CreateRoleDto {
  @ApiProperty({ example: 'Shift Supervisor' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  name!: string;

  @ApiPropertyOptional({ example: 'Opens and closes registers for a shift' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  description?: string;

  @ApiProperty({
    enum: PERMISSION_NAMES,
    isArray: true,
    description:
      'Permission names from GET /permissions. You can only grant permissions you have.',
  })
  @IsArray()
  @ArrayUnique()
  @IsIn(PERMISSION_NAMES, { each: true })
  permissions!: Permission[];
}

export class UpdateRoleDto extends PartialType(
  CreateRoleDto,
  UPDATE_DTO_OPTIONS,
) {}

export class RoleDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Store Manager' }) name!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) description!:
    string | null;
  @ApiProperty({ type: [String], example: ['employees:read', 'branches:read'] })
  permissions!: string[];
  @ApiProperty({ description: 'Employees (not deleted) with this role' })
  userCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class PermissionDto {
  @ApiProperty({ example: 'employees:read' }) name!: string;
  @ApiProperty({ example: 'users' }) module!: string;
  @ApiProperty() description!: string;
}
