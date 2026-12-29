import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { AuditAction } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsISO8601,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';
import {
  ListLimit,
  MAX_LIMIT,
  PaginationDto,
} from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';
import { AUDIT_ENTITY_TYPES } from '../audit.constants.js';

export class AuditChangeDto {
  @ApiProperty({ example: 'salary' }) field!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: '22000.00' })
  oldValue!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '25000.00' })
  newValue!: string | null;
}

class AuditActorDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class AuditLogDto {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: AUDIT_ENTITY_TYPES, example: 'Role' })
  entityType!: string;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Null when there is no record, e.g. a failed sign-in for an unknown email',
  })
  entityId!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'Store Manager',
    description: 'Name of the record at the time',
  })
  entityLabel!: string | null;
  @ApiProperty({ enum: AuditAction, enumName: 'AuditAction' })
  action!: AuditAction;
  @ApiProperty({
    type: [AuditChangeDto],
    description:
      'Fields that changed. CREATED lists the initial values, DELETED the last ones.',
  })
  changes!: AuditChangeDto[];
  @ApiPropertyOptional({
    type: AuditActorDto,
    nullable: true,
    description: 'Who did it; null for the system or a removed account',
  })
  actor!: AuditActorDto | null;
  @ApiPropertyOptional({ type: String, nullable: true }) ipAddress!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) userAgent!:
    string | null;
  @ApiProperty() createdAt!: Date;
}

export class AuditLogListDto implements PaginatedResult<AuditLogDto> {
  @ApiProperty({ type: [AuditLogDto] }) items!: AuditLogDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

/** Paging only; for per-record history endpoints. */
@ListLimit(MAX_LIMIT)
export class AuditHistoryQueryDto extends PickType(PaginationDto, [
  'page',
  'limit',
] as const) {}

@ListLimit(MAX_LIMIT)
export class AuditLogQueryDto extends AuditHistoryQueryDto {
  @ApiPropertyOptional({ enum: AUDIT_ENTITY_TYPES })
  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: string;

  @ApiPropertyOptional({ description: 'One record; combine with entityType' })
  @IsOptional()
  @IsUUID()
  entityId?: string;

  @ApiPropertyOptional({ enum: AuditAction, enumName: 'AuditAction' })
  @IsOptional()
  @IsEnum(AuditAction)
  action?: AuditAction;

  @ApiPropertyOptional({ description: 'Who acted (user ID)' })
  @IsOptional()
  @IsUUID()
  actorId?: string;

  @ApiPropertyOptional({
    example: 'Farhana',
    description:
      'Text to find in the record name (e.g. "EMP-0004 Farhana Akter", an email, a role or branch name), the name or email of who acted, or the IP address. Case-insensitive.',
  })
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00Z' })
  @IsOptional()
  @IsISO8601()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31T23:59:59Z' })
  @IsOptional()
  @IsISO8601()
  to?: string;
}
