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
  ApiTags,
} from '@nestjs/swagger';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../../infrastructure/images/image-upload.decorator.js';
import {
  CategoryDto,
  CategoryListDto,
  CategoryListQueryDto,
  CategoryOrderDto,
  CategoryStatusDto,
  CategoryTreeDto,
  CreateCategoryDto,
  UpdateCategoryDto,
} from '../dto/category.dto.js';
import {
  CATEGORY_IMAGES,
  CategoriesService,
} from '../services/categories.service.js';

const ID_PARAM = { name: 'id', description: 'Category ID' };
const IMAGE_PARAM = { name: 'key', enum: Object.keys(CATEGORY_IMAGES) };

@ApiTags('Catalog: categories')
@ApiBearerAuth()
@Controller('categories')
export class CategoriesController {
  constructor(private readonly categories: CategoriesService) {}

  @Get()
  @RequirePermissions('categories:read')
  @ApiOperation({
    summary: 'List categories',
    description:
      'Newest first; search matches name and slug. To pick one, use GET /lookups/categories or /lookups/nested-categories, which need no permission.',
  })
  @ApiOkResponse({ type: CategoryListDto })
  list(@Query() query: CategoryListQueryDto) {
    return this.categories.list(query);
  }

  @Get('tree')
  @RequirePermissions('categories:read')
  @ApiOperation({
    summary: 'Every category as a tree',
    description: 'Siblings in their order; for the drag-and-drop screen.',
  })
  @ApiOkResponse({ type: CategoryTreeDto })
  async tree(): Promise<CategoryTreeDto> {
    return { items: await this.categories.tree() };
  }

  @Put('order')
  @RequirePermissions('categories:write')
  @ApiOperation({
    summary: 'Save a reordered tree',
    description:
      'Each listed category takes the parent it is under and its position among its siblings (Laravel update-order). Returns the whole tree.',
  })
  @ApiOkResponse({ type: CategoryTreeDto })
  @ApiBadRequestResponse({
    description: 'An unknown category, or one listed twice.',
  })
  async reorder(@Body() dto: CategoryOrderDto): Promise<CategoryTreeDto> {
    return { items: await this.categories.reorder(dto.items) };
  }

  @Get(':id')
  @RequirePermissions('categories:read')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Get one category' })
  @ApiOkResponse({ type: CategoryDto })
  @ApiNotFoundResponse({ description: 'No category with this ID.' })
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.categories.findById(id);
  }

  @Post()
  @RequirePermissions('categories:write')
  @ApiOperation({
    summary: 'Add a category',
    description:
      'Goes last among its siblings. Images are uploaded afterwards with PUT /categories/:id/images/:key.',
  })
  @ApiCreatedResponse({ type: CategoryDto })
  @ApiBadRequestResponse({ description: 'Invalid fields or unknown parent.' })
  @ApiConflictResponse({ description: 'The slug is taken.' })
  create(@Body() dto: CreateCategoryDto) {
    return this.categories.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('categories:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Edit a category',
    description:
      'Send only what changes. A new parent puts it last among its new siblings.',
  })
  @ApiOkResponse({ type: CategoryDto })
  @ApiBadRequestResponse({
    description:
      'Invalid fields, an unknown parent, or a parent below the category itself.',
  })
  @ApiNotFoundResponse({ description: 'No category with this ID.' })
  @ApiConflictResponse({ description: 'The slug is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateCategoryDto,
  ) {
    return this.categories.update(id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('categories:write')
  @ApiParam(ID_PARAM)
  @ApiOperation({ summary: 'Show or hide a category' })
  @ApiOkResponse({ type: CategoryDto })
  @ApiNotFoundResponse({ description: 'No category with this ID.' })
  setStatus(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryStatusDto,
  ) {
    return this.categories.setStatus(id, dto.isActive);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('categories:delete')
  @ApiParam(ID_PARAM)
  @ApiOperation({
    summary: 'Delete a category',
    description:
      'Only while it has no sub-categories and no products; otherwise hide it.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse({ description: 'No category with this ID.' })
  @ApiConflictResponse({ description: 'It has sub-categories or products.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.categories.remove(id);
  }

  @Put(':id/images/:key')
  @RequirePermissions('categories:write')
  @ApiParam(ID_PARAM)
  @ApiParam(IMAGE_PARAM)
  @PublicImageUpload('The image')
  @ApiOperation({
    summary: 'Upload a logo or banner',
    description:
      'Replaces the previous one. Shrunk to fit (logos 320px, banners 1600px), stored as WebP and served publicly.',
  })
  @ApiOkResponse({ type: CategoryDto })
  @ApiNotFoundResponse({
    description: 'No category with this ID, or no such image.',
  })
  setImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.categories.setImage(id, key, file.buffer);
  }

  @Delete(':id/images/:key')
  @RequirePermissions('categories:write')
  @ApiParam(ID_PARAM)
  @ApiParam(IMAGE_PARAM)
  @ApiOperation({ summary: 'Remove a logo or banner' })
  @ApiOkResponse({ type: CategoryDto })
  @ApiNotFoundResponse({
    description: 'No category with this ID, or no such image.',
  })
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
  ) {
    return this.categories.setImage(id, key, null);
  }
}
