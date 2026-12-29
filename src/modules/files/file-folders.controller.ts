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
  Put,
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
  ApiTooManyRequestsResponse,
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
  FolderPinDto,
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

  @Put(':id/pin')
  @RequirePermissions('files:locked')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Set or change the PIN of a folder',
    description:
      '4 to 8 digits, stored hashed and never returned. It is asked for while the folder is locked (PATCH isLocked). Changing it closes the folder for everyone who opened it with the old one.',
  })
  @ApiOkResponse({ type: FolderDto })
  setPin(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FolderPinDto,
  ) {
    return this.library.setPin(user, id, dto.pin);
  }

  @Delete(':id/pin')
  @RequirePermissions('files:locked')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Remove the PIN of a folder',
    description:
      'A locked folder stays locked: only files:locked opens it then.',
  })
  @ApiOkResponse({ type: FolderDto })
  removePin(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.library.removePin(user, id);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  @RequirePermissions('files:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Open a locked folder with its PIN',
    description:
      'Opens it, and the folders inside that have no lock of their own, for this sign-in session for 1 hour. The folder stays locked for everyone else. A folder inside another locked folder opens only when both are open.',
  })
  @ApiOkResponse({ type: FolderDto })
  @ApiForbiddenResponse({
    description: 'WRONG_PIN, with attemptsLeft.',
  })
  @ApiConflictResponse({ description: 'The folder has no PIN.' })
  @ApiTooManyRequestsResponse({
    description:
      'PIN_ATTEMPTS: 5 wrong PINs in 15 minutes; retryAfterSeconds says how long to wait.',
  })
  unlock(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FolderPinDto,
  ) {
    return this.library.unlockFolder(user, id, dto.pin);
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
