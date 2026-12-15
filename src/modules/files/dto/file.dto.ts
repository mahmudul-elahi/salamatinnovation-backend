import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { FileKind, FileStatus } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import {
  LargeLimit,
  MAX_LARGE_LIMIT,
  MAX_LIMIT,
  PaginationDto,
} from '../../../common/pagination/pagination.dto.js';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import type { PaginatedResult } from '../../../common/pagination/paginated-result.interface.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

/** A folder ID, or "root" for files in no folder. */
export const ROOT = 'root';
const FOLDER_OR_ROOT =
  /^(root|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export class CreateUploadDto {
  @ApiProperty({ example: 'summer-banner.jpg', description: 'The file name' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name!: string;

  @ApiProperty({
    example: 'image/jpeg',
    description:
      'JPEG, PNG, WebP, GIF or AVIF images (10 MB), PDF (20 MB), MP4, WebM or MOV video (500 MB). The PUT must send this Content-Type.',
  })
  @IsString()
  @MaxLength(100)
  contentType!: string;

  @ApiProperty({
    example: 482133,
    description: 'Exact size in bytes; the PUT must send exactly this many',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  size!: number;

  @ApiPropertyOptional({
    description: 'Folder to put it in; none for the top level',
  })
  @IsOptional()
  @IsUUID()
  folderId?: string;

  @ApiPropertyOptional({ maxLength: 255 })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(255)
  altText?: string;
}

export class UpdateFileDto {
  @ApiPropertyOptional({
    description: 'Shown name (the stored file keeps its bytes)',
  })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  name?: string;

  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 255 })
  @Transform(trim)
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsString()
  @MaxLength(255)
  altText?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Move to this folder; null for the top level',
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsUUID()
  folderId?: string | null;
}

export class BulkDeleteFilesDto {
  @ApiProperty({ type: [String], maxItems: 100 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  ids!: string[];
}

export const FILE_SORT_FIELDS = ['createdAt', 'originalName', 'size'] as const;

export class FileListQueryDto extends PaginationDto {
  @LargeLimit(`At most ${MAX_LIMIT}, or ${MAX_LARGE_LIMIT} with folderId`)
  override limit: number = 20;

  override maxLimit(): number {
    return this.folderId ? MAX_LARGE_LIMIT : MAX_LIMIT;
  }

  @ApiPropertyOptional({ enum: FILE_SORT_FIELDS, default: 'createdAt' })
  @IsOptional()
  @IsIn(FILE_SORT_FIELDS)
  override sortBy?: (typeof FILE_SORT_FIELDS)[number] = undefined;

  @ApiPropertyOptional({
    description: `A folder ID, or "${ROOT}" for files in no folder; leave out for every file you may see`,
  })
  @IsOptional()
  @Matches(FOLDER_OR_ROOT, {
    message: 'folderId must be a folder ID or "root"',
  })
  folderId?: string;

  @ApiPropertyOptional({ enum: FileKind, enumName: 'FileKind' })
  @IsOptional()
  @IsEnum(FileKind)
  kind?: FileKind;
}

class FileUserDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class FileVariantDto {
  @ApiProperty({ example: 320 }) width!: number;
  @ApiProperty() url!: string;
}

export class FileDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'summer-banner.jpg' }) name!: string;
  @ApiProperty({ enum: FileKind, enumName: 'FileKind' }) kind!: FileKind;
  @ApiProperty({ example: 'image/jpeg' }) mimeType!: string;
  @ApiProperty({ description: 'Bytes' }) size!: number;
  @ApiPropertyOptional({ type: Number, nullable: true }) width!: number | null;
  @ApiPropertyOptional({ type: Number, nullable: true }) height!: number | null;
  @ApiPropertyOptional({ type: String, nullable: true }) altText!:
    string | null;
  @ApiPropertyOptional({ type: String, nullable: true }) folderId!:
    string | null;
  @ApiProperty({
    enum: FileStatus,
    enumName: 'FileStatus',
    description:
      'PENDING: waiting for its upload; SCANNING: waiting for the malware scanner; READY; REJECTED: malware found later',
  })
  status!: FileStatus;
  @ApiProperty({ description: 'Readable by anyone through its link' })
  isPublic!: boolean;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description:
      'Public files: a permanent link. Others: a link valid for an hour. Null until READY.',
  })
  url!: string | null;
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Images: the smallest copy (or the image), for grids',
  })
  thumbnailUrl!: string | null;
  @ApiProperty({
    type: [FileVariantDto],
    description: 'Images: smaller WebP copies, for srcset',
  })
  variants!: FileVariantDto[];
  @ApiPropertyOptional({ type: FileUserDto, nullable: true })
  uploadedBy!: FileUserDto | null;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class FileListDto implements PaginatedResult<FileDto> {
  @ApiProperty({ type: [FileDto] }) items!: FileDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}

export class SignedUploadDto {
  @ApiProperty({ description: 'PUT the bytes here' }) url!: string;
  @ApiProperty({ example: 'PUT' }) method!: 'PUT';
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description:
      'Send these headers with the PUT (Content-Type, Content-Length)',
  })
  headers!: Record<string, string>;
  @ApiProperty() expiresAt!: Date;
}

export class UploadCreatedDto {
  @ApiProperty({ type: FileDto }) file!: FileDto;
  @ApiProperty({ type: SignedUploadDto }) upload!: SignedUploadDto;
}

export class KindStatsDto {
  @ApiProperty() count!: number;
  @ApiProperty({ description: 'Bytes' }) bytes!: number;
}

/** One entry per file kind; a kind with no files has zeros. */
export class FileKindStatsDto implements Record<FileKind, KindStatsDto> {
  @ApiProperty({ type: KindStatsDto }) IMAGE!: KindStatsDto;
  @ApiProperty({ type: KindStatsDto }) PDF!: KindStatsDto;
  @ApiProperty({ type: KindStatsDto }) VIDEO!: KindStatsDto;
  @ApiProperty({ type: KindStatsDto }) DOCUMENT!: KindStatsDto;
  @ApiProperty({ type: KindStatsDto }) SPREADSHEET!: KindStatsDto;
  @ApiProperty({ type: KindStatsDto }) AUDIO!: KindStatsDto;
}

export class FileStatsDto {
  @ApiProperty() totalFiles!: number;
  @ApiProperty({ description: 'Bytes' }) totalBytes!: number;
  @ApiProperty({ type: FileKindStatsDto, description: 'By kind' })
  byKind!: FileKindStatsDto;
  @ApiProperty() folders!: number;
  @ApiProperty() lockedFolders!: number;
}

export class BulkDeleteResultDto {
  @ApiProperty() deleted!: number;
}
