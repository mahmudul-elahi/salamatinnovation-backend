import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import {
  CreateFolderDto,
  DeleteFolderQueryDto,
  FolderDto,
  FolderListDto,
  FolderListQueryDto,
  UpdateFolderDto,
} from './dto/file-folder.dto.js';
import { MediaLibraryService } from './media-library.service.js';

const ID_PARAM = { name: 'id', description: 'Folder ID' };

@ApiTags('Files')
@ApiBearerAuth()
@Controller('file-folders')
export class FileFoldersController {
  constructor(private readonly library: MediaLibraryService) {}

  @Get()
  @RequirePermissions('files:read')
  @ApiOperation({
    summary: 'Media library folders',
    description:
      'Every folder (build the tree from parentId), or those directly in one. Locked folders are listed, with canOpen false for people without files:locked. asRoleId previews canOpen for a role (needs files:locked).',
  })
  @ApiOkResponse({ type: FolderListDto })
  async list(
    @CurrentUser() user: RequestUser,
    @Query() query: FolderListQueryDto,
  ): Promise<FolderListDto> {
    return {
      items: await this.library.listFolders(
        user,
        query.parentId,
        query.asRoleId,
      ),
    };
  }

  @Post()
  @RequirePermissions('files:write')
  @ApiOperation({ summary: 'Create a folder' })
  @ApiCreatedResponse({ type: FolderDto })
  @ApiConflictResponse({ description: 'The name is taken in that folder.' })
  @ApiForbiddenResponse({ description: 'The parent is locked.' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateFolderDto) {
    return this.library.createFolder(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('files:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Rename, move, lock or unlock a folder',
    description: 'Locking and unlocking need files:locked.',
  })
  @ApiOkResponse({ type: FolderDto })
  @ApiConflictResponse({
    description: 'Name taken, or a move into itself.',
  })
  @ApiForbiddenResponse({ description: 'Locked, or files:locked missing.' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateFolderDto,
  ) {
    return this.library.updateFolder(user, id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('files:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a folder',
    description:
      'Only an empty one, unless recursive=true, which deletes the folders and files inside too.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No such folder.' })
  @ApiConflictResponse({
    description: 'Not empty, or a file inside is still used by a record.',
  })
  async remove(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DeleteFolderQueryDto,
  ): Promise<void> {
    await this.library.deleteFolder(user, id, query.recursive === true);
  }
}
