import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import {
  publicImagePipe,
  PublicImageUpload,
} from '../../../infrastructure/images/image-upload.decorator.js';
import {
  CreateMoneyCategoryDto,
  MoneyCategoryDto,
  MoneyCategoryListDto,
  UpdateMoneyCategoryDto,
} from '../dto/category.dto.js';
import type { CategoryKind } from '../money-entry-rules.js';
import { MoneyCategoriesService } from '../services/money-categories.service.js';

const NOT_FOUND = { description: 'No category with this ID.' };
const NAME_TAKEN = { description: 'The name is already used.' };

function categoryController(
  kind: CategoryKind,
  resource: 'expense_categories' | 'income_categories',
) {
  abstract class CategoryController {
    @Inject(MoneyCategoriesService)
    readonly categories!: MoneyCategoriesService;

    @Get()
    @RequirePermissions(`${resource}:read`)
    @ApiOperation({ summary: 'List categories, by name' })
    @ApiOkResponse({ type: MoneyCategoryListDto })
    list(@Query() query: PaginationDto) {
      return this.categories.list(kind, query);
    }

    @Get(':id')
    @RequirePermissions(`${resource}:read`)
    @ApiOperation({ summary: 'One category' })
    @ApiOkResponse({ type: MoneyCategoryDto })
    @ApiNotFoundResponse(NOT_FOUND)
    get(@Param('id', ParseUUIDPipe) id: string) {
      return this.categories.findById(kind, id);
    }

    @Post()
    @RequirePermissions(`${resource}:write`)
    @IdempotentRoute()
    @ApiOperation({
      summary: 'Add a category',
      description: 'Shared by every branch; it gets its own account.',
    })
    @ApiCreatedResponse({ type: MoneyCategoryDto })
    @ApiConflictResponse(NAME_TAKEN)
    create(@Body() dto: CreateMoneyCategoryDto) {
      return this.categories.create(kind, dto);
    }

    @Patch(':id')
    @RequirePermissions(`${resource}:write`)
    @ApiOperation({ summary: 'Rename, close or reopen a category' })
    @ApiOkResponse({ type: MoneyCategoryDto })
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse(NAME_TAKEN)
    update(
      @Param('id', ParseUUIDPipe) id: string,
      @Body() dto: UpdateMoneyCategoryDto,
    ) {
      return this.categories.update(kind, id, dto);
    }

    @Delete(':id')
    @HttpCode(204)
    @RequirePermissions(`${resource}:delete`)
    @ApiOperation({ summary: 'Delete a category nothing was booked to' })
    @ApiNoContentResponse({ description: 'Deleted.' })
    @ApiNotFoundResponse(NOT_FOUND)
    @ApiConflictResponse({
      description: 'Entries were booked to it; close it instead.',
    })
    remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
      return this.categories.remove(kind, id);
    }

    @Put(':id/logo')
    @RequirePermissions(`${resource}:write`)
    @PublicImageUpload('The logo')
    @ApiOperation({ summary: 'Set the logo' })
    @ApiOkResponse({ type: MoneyCategoryDto })
    @ApiNotFoundResponse(NOT_FOUND)
    setLogo(
      @Param('id', ParseUUIDPipe) id: string,
      @UploadedFile(publicImagePipe) file: FileToUpload,
    ) {
      return this.categories.setLogo(kind, id, file.buffer);
    }

    @Delete(':id/logo')
    @RequirePermissions(`${resource}:write`)
    @ApiOperation({ summary: 'Remove the logo' })
    @ApiOkResponse({ type: MoneyCategoryDto })
    @ApiNotFoundResponse(NOT_FOUND)
    removeLogo(@Param('id', ParseUUIDPipe) id: string) {
      return this.categories.setLogo(kind, id, null);
    }
  }
  return CategoryController;
}

@ApiTags('Finance: expenses')
@ApiBearerAuth()
@Controller('expense-categories')
export class ExpenseCategoriesController extends categoryController(
  'EXPENSE',
  'expense_categories',
) {}

@ApiTags('Finance: other income')
@ApiBearerAuth()
@Controller('income-categories')
export class IncomeCategoriesController extends categoryController(
  'INCOME',
  'income_categories',
) {}
