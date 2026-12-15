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
  type Type,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiProperty,
  ApiTags,
} from '@nestjs/swagger';
import type { Permission } from '../../common/constants/permissions.constants.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { PaginationMetaDto } from '../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import type { ContentDef } from './content.js';
import { ContentService } from './content.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const rename = (type: Type<object>, name: string) =>
  Object.defineProperty(type, 'name', { value: name });

const lists = new Map<Type<object>, Type<object>>();

/** `{ items, meta }` of a DTO, as Swagger shows it. */
export function listOf(dto: Type<object>): Type<object> {
  const known = lists.get(dto);
  if (known) return known;
  class ListDto {
    @ApiProperty({ type: [dto] }) items!: object[];
    @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  }
  rename(ListDto, dto.name.replace(/Dto$/, 'ListDto'));
  lists.set(dto, ListDto);
  return ListDto;
}

/** The staff routes of one kind of content. */
export function contentController(def: ContentDef): Type<object> {
  const can = (action: string) =>
    RequirePermissions(`${def.permission}:${action}` as Permission);
  const noun = def.noun.toLowerCase();

  class ContentController {
    constructor(readonly content: ContentService) {}

    @Get()
    @can('read')
    @ApiOperation({ summary: `List: ${noun}` })
    @ApiOkResponse({ type: listOf(def.dto) })
    list(@Query() query: PaginationDto) {
      return this.content.list(def, query);
    }

    @Get(':id')
    @can('read')
    @ApiOperation({ summary: `Get one: ${noun}` })
    @ApiOkResponse({ type: def.dto })
    @ApiNotFoundResponse()
    findOne(@Param('id', ParseUUIDPipe) id: string) {
      return this.content.find(def, { id });
    }

    @Post()
    @IdempotentRoute()
    @can('write')
    @ApiOperation({ summary: `Add: ${noun}` })
    @ApiCreatedResponse({ type: def.dto })
    @ApiBadRequestResponse()
    create(@CurrentUser('id') actorId: string, @Body() dto: object) {
      return this.content.create(def, actorId, dto);
    }

    @Patch(':id')
    @can('write')
    @ApiOperation({ summary: `Change: ${noun}` })
    @ApiOkResponse({ type: def.dto })
    @ApiBadRequestResponse()
    @ApiNotFoundResponse()
    update(
      @CurrentUser('id') actorId: string,
      @Param('id', ParseUUIDPipe) id: string,
      @Body() dto: object,
    ) {
      return this.content.update(def, actorId, id, dto);
    }

    @Delete(':id')
    @HttpCode(204)
    @can('delete')
    @ApiOperation({ summary: `Delete: ${noun}` })
    @ApiNoContentResponse()
    @ApiNotFoundResponse()
    @ApiConflictResponse({ description: 'Something uses it.' })
    remove(@Param('id', ParseUUIDPipe) id: string) {
      return this.content.remove(def, id);
    }
  }
  // Validation and Swagger read the body's class from here.
  const types = (method: string, list: unknown[]) =>
    Reflect.defineMetadata(
      'design:paramtypes',
      list,
      ContentController.prototype,
      method,
    );
  types('list', [def.query ?? PaginationDto]);
  types('create', [String, def.create]);
  types('update', [String, String, def.update]);

  // The constructor metadata TypeScript only writes for a decorated class.
  Reflect.defineMetadata(
    'design:paramtypes',
    [ContentService],
    ContentController,
  );
  const controller = def.images
    ? withImages(ContentController, def, can('write'))
    : ContentController;
  rename(
    controller,
    `${def.model[0].toUpperCase()}${def.model.slice(1)}Controller`,
  );
  Controller(def.path)(controller);
  ApiTags(def.tag)(controller);
  ApiBearerAuth()(controller);
  return controller;
}

function withImages(
  base: Type<{ content: ContentService }>,
  def: ContentDef,
  canWrite: MethodDecorator,
): Type<object> {
  const key = { name: 'key', enum: Object.keys(def.images!) };

  class ContentImagesController extends base {
    @Put(':id/images/:key')
    @canWrite
    @ApiOperation({ summary: `Set an image: ${def.noun.toLowerCase()}` })
    @ApiParam(key)
    @PublicImageUpload('The image')
    @ApiOkResponse({ type: def.dto })
    @ApiNotFoundResponse()
    setImage(
      @Param('id', ParseUUIDPipe) id: string,
      @Param('key') name: string,
      @UploadedFile(publicImagePipe) file: FileToUpload,
    ) {
      return this.content.setImage(def, id, name, file.buffer);
    }

    @Delete(':id/images/:key')
    @canWrite
    @ApiOperation({ summary: `Remove an image: ${def.noun.toLowerCase()}` })
    @ApiParam(key)
    @ApiOkResponse({ type: def.dto })
    @ApiNotFoundResponse()
    removeImage(
      @Param('id', ParseUUIDPipe) id: string,
      @Param('key') name: string,
    ) {
      return this.content.setImage(def, id, name, null);
    }
  }
  return ContentImagesController;
}
