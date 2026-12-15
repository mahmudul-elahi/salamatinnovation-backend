import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DocumentJobStatus } from '@prisma/client';
import {
  IsIn,
  IsObject,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { DOCUMENT_FORMATS, type DocumentFormatName } from '../document-kind.js';

export class CreateDocumentDto {
  @ApiProperty({
    example: 'employees.list',
    description: 'See GET /documents/kinds',
  })
  @IsString()
  @MaxLength(100)
  kind!: string;

  @ApiProperty({ enum: DOCUMENT_FORMATS, example: 'xlsx' })
  @IsIn(DOCUMENT_FORMATS)
  format!: DocumentFormatName;

  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: "The kind's parameters (filters…); see its `params` schema",
    example: { search: 'rahim' },
  })
  @IsOptional()
  @IsObject()
  params?: Record<string, unknown>;
}

export class DocumentJobDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'employees.list' }) kind!: string;
  @ApiProperty({ enum: DOCUMENT_FORMATS }) format!: DocumentFormatName;
  @ApiProperty({ enum: DocumentJobStatus, enumName: 'DocumentJobStatus' })
  status!: DocumentJobStatus;
  @ApiProperty({ description: '0-100' }) progress!: number;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Why it failed',
  })
  error!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'employees-2026-12-03.xlsx',
  })
  fileName!: string | null;
  @ApiPropertyOptional({ type: Number, nullable: true, description: 'Bytes' })
  size!: number | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'When DONE: a download link valid one hour (no login needed). GET /documents/:id/download works too.',
  })
  url!: string | null;
  @ApiProperty({ description: 'After this, the file is deleted' })
  expiresAt!: Date;
  @ApiProperty() createdAt!: Date;
  @ApiPropertyOptional({ type: Date, nullable: true }) finishedAt!: Date | null;
}

export class DocumentJobListDto {
  @ApiProperty({ type: [DocumentJobDto] }) items!: DocumentJobDto[];
}

export class DocumentKindDto {
  @ApiProperty({ example: 'employees.list' }) kind!: string;
  @ApiProperty() description!: string;
  @ApiProperty({
    example: 'employees:read',
    description:
      'Needed to request it (the list holds only kinds you may request). Downloading, listing and deleting your own documents need no permission.',
  })
  permission!: string;
  @ApiProperty({ enum: DOCUMENT_FORMATS, isArray: true })
  formats!: DocumentFormatName[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'JSON Schema of `params`',
  })
  params!: Record<string, unknown>;
}

export class DocumentKindListDto {
  @ApiProperty({ type: [DocumentKindDto] }) items!: DocumentKindDto[];
}
