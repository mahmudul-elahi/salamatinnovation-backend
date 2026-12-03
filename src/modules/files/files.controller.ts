import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiQuery,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  BulkDeleteFilesDto,
  BulkDeleteResultDto,
  CreateUploadDto,
  FileDto,
  FileListDto,
  FileListQueryDto,
  FileStatsDto,
  UpdateFileDto,
  UploadCreatedDto,
} from './dto/file.dto.js';
import { MediaLibraryService } from './media-library.service.js';

/** Through the API: up to 10 files of 20 MB; videos go direct. */
const MAX_API_UPLOAD_BYTES = 20 * 1024 * 1024;
const MAX_API_UPLOAD_FILES = 10;
const ID_PARAM = { name: 'id', description: 'File ID' };

@ApiTags('Files')
@ApiBearerAuth()
@Controller('files')
export class FilesController {
  constructor(private readonly library: MediaLibraryService) {}

  @Get()
  @RequirePermissions('files:read')
  @ApiOperation({
    summary: 'Media library files',
    description:
      'Newest first. Filter by folder (or "root"), kind, and a search in the name and alt text. Files in locked folders are left out unless you hold files:locked.',
  })
  @ApiOkResponse({ type: FileListDto })
  @ApiForbiddenResponse({
    description: 'The folder is locked (FOLDER_LOCKED).',
  })
  list(@CurrentUser() user: RequestUser, @Query() query: FileListQueryDto) {
    return this.library.list(user, query);
  }

  @Get('stats')
  @RequirePermissions('files:read')
  @ApiOperation({ summary: 'Totals by kind, and folder counts' })
  @ApiOkResponse({ type: FileStatsDto })
  stats() {
    return this.library.stats();
  }

  @Get(':id')
  @RequirePermissions('files:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'One media file' })
  @ApiOkResponse({ type: FileDto })
  @ApiNotFoundResponse({
    description: 'No such file, or in a folder you cannot open.',
  })
  get(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.library.get(user, id);
  }

  @Post('uploads')
  @RequirePermissions('files:write')
  @ApiOperation({
    summary: 'Start a direct upload (any size up to the limit, videos too)',
    description:
      '1. Call this with the name, type and exact size. 2. PUT the bytes to `upload.url` with `upload.headers` within 30 minutes (straight to storage, not through the API). 3. Call POST /files/:id/confirm. The storage server refuses a different type or size; confirm checks the bytes themselves. Unconfirmed uploads are deleted after a day.',
  })
  @ApiCreatedResponse({ type: UploadCreatedDto })
  @ApiBadRequestResponse({ description: 'Type not accepted, or too large.' })
  createUpload(@CurrentUser() user: RequestUser, @Body() dto: CreateUploadDto) {
    return this.library.createUpload(user, dto);
  }

  @Post(':id/confirm')
  @HttpCode(200)
  @RequirePermissions('files:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Finish a direct upload',
    description:
      'Checks the uploaded bytes (size, real type), scans them for malware, and makes smaller copies of images. The file is READY, or SCANNING while the scanner is down. A file that fails is deleted.',
  })
  @ApiOkResponse({ type: FileDto })
  @ApiBadRequestResponse({
    description: 'The bytes are not what was announced.',
  })
  @ApiNotFoundResponse({
    description: 'No upload of yours waiting with this ID.',
  })
  @ApiConflictResponse({ description: 'Nothing uploaded yet.' })
  @ApiUnprocessableEntityResponse({ description: 'Malware found.' })
  confirm(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.library.confirm(user, id);
  }

  @Post()
  @RequirePermissions('files:write')
  @IdempotentRoute()
  @UseInterceptors(
    FilesInterceptor('files', MAX_API_UPLOAD_FILES, {
      limits: { fileSize: MAX_API_UPLOAD_BYTES, files: MAX_API_UPLOAD_FILES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['files'],
      properties: {
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description:
            'Up to 10 images or PDFs, 20 MB each (videos: POST /files/uploads)',
        },
        folderId: {
          type: 'string',
          description: 'Folder; none for the top level',
        },
      },
    },
  })
  @ApiQuery({ name: 'folderId', required: false })
  @ApiOperation({
    summary: 'Upload files through the API',
    description:
      'For small files. Each is checked from its bytes and scanned; if any is refused, none is kept.',
  })
  @ApiCreatedResponse({ type: [FileDto] })
  @ApiBadRequestResponse({ description: 'A file is not accepted.' })
  @ApiPayloadTooLargeResponse({ description: 'A file is over 20 MB.' })
  @ApiUnprocessableEntityResponse({ description: 'Malware found.' })
  upload(
    @CurrentUser() user: RequestUser,
    @UploadedFiles(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_API_UPLOAD_BYTES }),
        ],
      }),
    )
    files: FileToUpload[],
    @Query('folderId', new ParseUUIDPipe({ optional: true })) folderId?: string,
    @Body('folderId') bodyFolderId?: string,
  ) {
    return this.library.upload(
      user,
      folderId ?? (bodyFolderId || undefined),
      files,
    );
  }

  @Patch(':id')
  @RequirePermissions('files:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Rename, set alt text, or move to a folder' })
  @ApiOkResponse({ type: FileDto })
  @ApiNotFoundResponse({ description: 'No such file or folder.' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFileDto,
  ) {
    return this.library.update(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('files:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Delete a media file' })
  @ApiNoContentResponse({ description: 'Deleted, with its copies.' })
  @ApiNotFoundResponse({ description: 'No such file.' })
  @ApiConflictResponse({ description: 'Still used by a record.' })
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.library.remove(user, [id]);
  }

  @Post('bulk-delete')
  @HttpCode(200)
  @RequirePermissions('files:delete')
  @ApiOperation({
    summary: 'Delete several media files',
    description: 'All or nothing: refused if any is missing or still in use.',
  })
  @ApiOkResponse({ type: BulkDeleteResultDto })
  @ApiNotFoundResponse({ description: 'A file was not found.' })
  @ApiConflictResponse({ description: 'A file is still used by a record.' })
  async bulkDelete(
    @CurrentUser() user: RequestUser,
    @Body() dto: BulkDeleteFilesDto,
  ): Promise<BulkDeleteResultDto> {
    return { deleted: await this.library.remove(user, dto.ids) };
  }
}
