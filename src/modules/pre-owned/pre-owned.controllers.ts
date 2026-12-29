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
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import {
  CreatePreOwnedDto,
  ImageOrderDto,
  PreOwnedDto,
  PreOwnedListDto,
  PreOwnedQueryDto,
  UpdatePreOwnedDto,
} from './pre-owned.dto.js';
import { PreOwnedService } from './pre-owned.service.js';
import {
  AnswerSellRequestDto,
  SellRequestQueryDto,
  StaffSellRequestDto,
  StaffSellRequestListDto,
} from './sell-request.dto.js';
import { SellRequestsService } from './sell-requests.service.js';

@ApiTags('Pre-owned devices')
@ApiBearerAuth()
@Controller('pre-owned')
export class PreOwnedController {
  constructor(private readonly devices: PreOwnedService) {}

  @Get()
  @RequirePermissions('pre_owned:read')
  @ApiOperation({
    summary: 'List used devices for sale',
    description: 'Search matches the product, SKU and serial.',
  })
  @ApiOkResponse({ type: PreOwnedListDto })
  list(@Query() query: PreOwnedQueryDto) {
    return this.devices.list(query);
  }

  @Get(':id')
  @RequirePermissions('pre_owned:read')
  @ApiOperation({ summary: 'Get one device' })
  @ApiOkResponse({ type: PreOwnedDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.findById(id);
  }

  @Post()
  @RequirePermissions('pre_owned:write')
  @ApiOperation({
    summary: 'List a device for sale',
    description:
      'A unit in stock, by its serial. Selling that unit, online or at the counter, sells the device; a return lists it again.',
  })
  @ApiCreatedResponse({ type: PreOwnedDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse({ description: 'Not in stock, or listed already.' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePreOwnedDto) {
    return this.devices.create(user.id, dto);
  }

  @Patch(':id')
  @RequirePermissions('pre_owned:write')
  @ApiOperation({
    summary:
      'Change a device: price, details, care plans, gifts, isActive, isSold',
    description: 'Lists replace the ones it has. Orders keep their price.',
  })
  @ApiOkResponse({ type: PreOwnedDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse({
    description: 'isSold: true while an order has it, or false after a sale.',
  })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdatePreOwnedDto,
  ) {
    return this.devices.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('pre_owned:delete')
  @ApiOperation({ summary: 'Take a device off the list; it stays in stock' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'An order or coupon has it.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.devices.remove(id);
  }

  @Post(':id/images')
  @RequirePermissions('pre_owned:write')
  @PublicImageUpload('A photo')
  @ApiOperation({ summary: 'Add a photo; the first is the main one' })
  @ApiCreatedResponse({ type: PreOwnedDto })
  addImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.devices.addImage(id, file.buffer);
  }

  @Put(':id/images/order')
  @RequirePermissions('pre_owned:write')
  @ApiOperation({ summary: 'Save a new photo order' })
  @ApiOkResponse({ type: PreOwnedDto })
  orderImages(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ImageOrderDto,
  ) {
    return this.devices.orderImages(id, dto.ids);
  }

  @Delete(':id/images/:imageId')
  @RequirePermissions('pre_owned:write')
  @ApiOperation({ summary: 'Remove a photo' })
  @ApiOkResponse({ type: PreOwnedDto })
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.devices.removeImage(id, imageId);
  }
}

@ApiTags('Sell device requests')
@ApiBearerAuth()
@Controller('sell-device-requests')
export class SellRequestsController {
  constructor(private readonly requests: SellRequestsService) {}

  @Get()
  @RequirePermissions('sell_device_requests:read')
  @ApiOperation({
    summary: 'Used devices customers offer us, newest first',
    description: 'Search matches number, title, model, phone and customer.',
  })
  @ApiOkResponse({ type: StaffSellRequestListDto })
  list(@Query() query: SellRequestQueryDto) {
    return this.requests.list(query);
  }

  @Get(':id')
  @RequirePermissions('sell_device_requests:read')
  @ApiOperation({ summary: 'Get one request' })
  @ApiOkResponse({ type: StaffSellRequestDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.requests.findById(id);
  }

  @Patch(':id')
  @RequirePermissions('sell_device_requests:write')
  @ApiOperation({ summary: 'Answer it: status and a note for staff' })
  @ApiOkResponse({ type: StaffSellRequestDto })
  answer(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AnswerSellRequestDto,
  ) {
    return this.requests.answer(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('sell_device_requests:delete')
  @ApiOperation({ summary: 'Delete a request and its photos' })
  @ApiNoContentResponse()
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.requests.remove(id);
  }
}

@ApiTags('Contacts')
@ApiBearerAuth()
@Controller('contacts/:id/sell-requests')
export class ContactSellRequestsController {
  constructor(private readonly requests: SellRequestsService) {}

  @Get()
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: 'Devices a contact offered us' })
  @ApiOkResponse({ type: StaffSellRequestListDto })
  list(
    @Param('id', ParseUUIDPipe) contactId: string,
    @Query() query: SellRequestQueryDto,
  ) {
    return this.requests.list(query, contactId);
  }
}
