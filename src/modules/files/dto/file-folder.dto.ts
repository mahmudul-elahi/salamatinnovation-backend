import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { IsOptionalNotNull } from '../../../common/validation/optional-not-null.js';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;
const toBoolean = ({ value }: { value: unknown }) =>
  value === 'true' ? true : value === 'false' ? false : value;

/** No slashes: names are shown as paths. */
const NAME = /^[^/\\]+$/;

export class CreateFolderDto {
  @ApiProperty({ example: 'Banners' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, { message: 'name cannot contain / or \\' })
  name!: string;

  @ApiPropertyOptional({ description: 'Parent folder; none for the top level' })
  @IsOptional()
  @IsUUID()
  parentId?: string;
}

export class UpdateFolderDto {
  @ApiPropertyOptional()
  @Transform(trim)
  @IsOptionalNotNull()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  @Matches(NAME, { message: 'name cannot contain / or \\' })
  name?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    description: 'Move under this folder; null for the top level',
  })
  @IsOptional()
  @ValidateIf((_o, value) => value !== null)
  @IsUUID()
  parentId?: string | null;

  @ApiPropertyOptional({
    description: 'Lock or unlock (needs files:locked)',
  })
  @IsOptionalNotNull()
  @IsBoolean()
  isLocked?: boolean;
}

export class FolderPinDto {
  @ApiProperty({ example: '4821', description: '4 to 8 digits' })
  @Matches(/^\d{4,8}$/, { message: 'pin must be 4 to 8 digits' })
  pin!: string;
}

export class FolderListQueryDto {
  @ApiPropertyOptional({
    description:
      'Only the folders directly in this one ("root" for the top level); leave out for all',
  })
  @IsOptional()
  @Matches(/^(root|[0-9a-f-]{36})$/i, {
    message: 'parentId must be a folder ID or "root"',
  })
  parentId?: string;

  @ApiPropertyOptional({
    description:
      'Preview: canOpen as people with this role would see it (they need files:read to open any folder, and files:locked for locked ones). Needs files:locked.',
  })
  @IsOptional()
  @IsUUID()
  asRoleId?: string;
}

export class DeleteFolderQueryDto {
  @ApiPropertyOptional({
    description:
      'true also deletes the folders and files inside (needs files:delete); otherwise only an empty folder is deleted',
  })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  recursive?: boolean;
}

export class FolderDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) parentId!:
    string | null;
  @ApiProperty({ description: 'Locked itself' }) isLocked!: boolean;
  @ApiProperty({
    description:
      'Locked itself or by a folder above it: its files need files:locked, or the PIN',
  })
  locked!: boolean;
  @ApiProperty({
    description:
      'Whether you may open it now: files:locked, or its PIN entered in this session',
  })
  canOpen!: boolean;
  @ApiProperty({ description: 'POST /file-folders/{id}/unlock opens it' })
  hasPin!: boolean;
  @ApiProperty() fileCount!: number;
  @ApiProperty() folderCount!: number;
  @ApiProperty() createdAt!: Date;
  @ApiProperty() updatedAt!: Date;
}

export class FolderListDto {
  @ApiProperty({ type: [FolderDto] }) items!: FolderDto[];
}
