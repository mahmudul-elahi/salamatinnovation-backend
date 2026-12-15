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
import { billPipe, BillUpload } from '../purchases/controllers/bill-upload.js';
import {
  CreateProductVerificationDto,
  CreateWarrantyClaimDto,
  CreateWarrantyPolicyDto,
  CreateWarrantyRequestDto,
  DecideDto,
  ProductVerificationDto,
  ProductVerificationListDto,
  ReviewQueryDto,
  UpdateProductVerificationDto,
  UpdateWarrantyPolicyDto,
  UpdateWarrantyRequestDto,
  WarrantyCheckDto,
  WarrantyCheckQueryDto,
  WarrantyClaimDto,
  WarrantyClaimListDto,
  WarrantyPolicyDto,
  WarrantyPolicyListDto,
  WarrantyPolicyQueryDto,
  WarrantyRequestDto,
  WarrantyRequestListDto,
  WarrantyRequestQueryDto,
} from './dto/after-sales.dto.js';
import { ProductVerificationsService } from './services/product-verifications.service.js';
import { WarrantyClaimsService } from './services/warranty-claims.service.js';
import { WarrantyPoliciesService } from './services/warranty-policies.service.js';
import { WarrantyRequestsService } from './services/warranty-requests.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const NOT_FOUND = { description: 'Not found.' };

@ApiTags('Warranty: policies')
@ApiBearerAuth()
@Controller('warranty-policies')
export class WarrantyPoliciesController {
  constructor(private readonly policies: WarrantyPoliciesService) {}

  @Get()
  @RequirePermissions('warranties:read')
  @ApiOperation({ summary: 'List warranty policies, by title' })
  @ApiOkResponse({ type: WarrantyPolicyListDto })
  list(@Query() query: WarrantyPolicyQueryDto) {
    return this.policies.list(query);
  }

  @Get(':id')
  @RequirePermissions('warranties:read')
  @ApiOperation({ summary: 'One warranty policy' })
  @ApiOkResponse({ type: WarrantyPolicyDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.policies.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Add a warranty policy' })
  @ApiCreatedResponse({ type: WarrantyPolicyDto })
  @ApiConflictResponse({ description: 'The title is taken.' })
  create(@Body() dto: CreateWarrantyPolicyDto) {
    return this.policies.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Edit a warranty policy' })
  @ApiOkResponse({ type: WarrantyPolicyDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'The title is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWarrantyPolicyDto,
  ) {
    return this.policies.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('warranties:delete')
  @ApiOperation({ summary: 'Delete a warranty policy' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.policies.remove(id);
  }
}

@ApiTags('Warranty: requests')
@ApiBearerAuth()
@Controller('warranty-requests')
export class WarrantyRequestsController {
  constructor(private readonly requests: WarrantyRequestsService) {}

  @Get()
  @RequirePermissions('warranties:read')
  @ApiOperation({
    summary: 'List warranty requests',
    description:
      'Newest first. Search matches number, name, phone, product and serial.',
  })
  @ApiOkResponse({ type: WarrantyRequestListDto })
  list(@Query() query: WarrantyRequestQueryDto) {
    return this.requests.list(query);
  }

  @Get(':id')
  @RequirePermissions('warranties:read')
  @ApiOperation({ summary: 'One warranty request' })
  @ApiOkResponse({ type: WarrantyRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.requests.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Enter a warranty request for a customer' })
  @ApiCreatedResponse({ type: WarrantyRequestDto })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateWarrantyRequestDto,
  ) {
    return this.requests.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Edit the request, its status or admin note' })
  @ApiOkResponse({ type: WarrantyRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateWarrantyRequestDto,
  ) {
    return this.requests.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('warranties:delete')
  @ApiOperation({ summary: 'Delete the request and its files' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.requests.remove(id);
  }

  @Post(':id/attachments')
  @IdempotentRoute()
  @RequirePermissions('warranties:write')
  @BillUpload()
  @ApiOperation({ summary: 'Attach a photo or PDF (at most 5)' })
  @ApiCreatedResponse({ type: WarrantyRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({ description: 'It has 5 files.' })
  addAttachment(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(billPipe()) file: FileToUpload,
  ) {
    return this.requests.addAttachment(user, id, file);
  }

  @Delete(':id/attachments/:attachmentId')
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Remove an attachment' })
  @ApiOkResponse({ type: WarrantyRequestDto })
  @ApiNotFoundResponse(NOT_FOUND)
  removeAttachment(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('attachmentId', ParseUUIDPipe) attachmentId: string,
  ) {
    return this.requests.removeAttachment(id, attachmentId);
  }
}

@ApiTags('Warranty: claims')
@ApiBearerAuth()
@Controller('warranty-claims')
export class WarrantyClaimsController {
  constructor(private readonly claims: WarrantyClaimsService) {}

  @Get()
  @RequirePermissions('warranties:read')
  @ApiOperation({
    summary: 'List warranty claims',
    description:
      'Of every branch, newest first. Search matches serial, sale number and customer.',
  })
  @ApiOkResponse({ type: WarrantyClaimListDto })
  list(@Query() query: ReviewQueryDto) {
    return this.claims.list(query);
  }

  @Get('check')
  @RequirePermissions('warranties:read')
  @ApiOperation({
    summary: 'Is this unit under warranty?',
    description: 'Its sale and warranty end date, whichever branch sold it.',
  })
  @ApiOkResponse({ type: WarrantyCheckDto })
  @ApiNotFoundResponse({ description: 'The serial is not known.' })
  check(@Query() { serial }: WarrantyCheckQueryDto) {
    return this.claims.check(serial);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('warranties:write')
  @ApiOperation({
    summary: 'Make a warranty claim',
    description:
      'Out of warranty is allowed; the claim says so. One per sale of a unit.',
  })
  @ApiCreatedResponse({ type: WarrantyClaimDto })
  @ApiNotFoundResponse({ description: 'The serial is not known.' })
  @ApiConflictResponse({
    description: 'Not with a customer, returned, or claimed already.',
  })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateWarrantyClaimDto,
  ) {
    return this.claims.create(user, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('warranties:write')
  @ApiOperation({ summary: 'Approve or reject the claim' })
  @ApiOkResponse({ type: WarrantyClaimDto })
  @ApiNotFoundResponse(NOT_FOUND)
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.claims.decide(id, dto);
  }
}

@ApiTags('Product verifications')
@ApiBearerAuth()
@Controller('product-verifications')
export class ProductVerificationsController {
  constructor(private readonly verifications: ProductVerificationsService) {}

  @Get()
  @RequirePermissions('product_verifications:read')
  @ApiOperation({
    summary: 'List product verification requests',
    description:
      'Newest first. Search matches name, phone, code, shop and product.',
  })
  @ApiOkResponse({ type: ProductVerificationListDto })
  list(@Query() query: ReviewQueryDto) {
    return this.verifications.list(query);
  }

  @Get(':id')
  @RequirePermissions('product_verifications:read')
  @ApiOperation({ summary: 'One product verification request' })
  @ApiOkResponse({ type: ProductVerificationDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.verifications.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('product_verifications:write')
  @ApiOperation({ summary: 'Enter a request for a customer' })
  @ApiCreatedResponse({ type: ProductVerificationDto })
  @ApiBadRequestResponse({ description: 'An unknown product or place.' })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateProductVerificationDto,
  ) {
    return this.verifications.create(user, dto);
  }

  @Patch(':id')
  @RequirePermissions('product_verifications:write')
  @ApiOperation({ summary: 'Edit the request' })
  @ApiOkResponse({ type: ProductVerificationDto })
  @ApiBadRequestResponse({ description: 'An unknown product or place.' })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateProductVerificationDto,
  ) {
    return this.verifications.update(id, dto);
  }

  @Patch(':id/status')
  @RequirePermissions('product_verifications:write')
  @ApiOperation({ summary: 'Approve or reject the request' })
  @ApiOkResponse({ type: ProductVerificationDto })
  @ApiNotFoundResponse(NOT_FOUND)
  decide(@Param('id', ParseUUIDPipe) id: string, @Body() dto: DecideDto) {
    return this.verifications.decide(id, dto);
  }

  @Put(':id/invoice')
  @RequirePermissions('product_verifications:write')
  @BillUpload()
  @ApiOperation({ summary: "Attach the customer's invoice (replaces the old)" })
  @ApiOkResponse({ type: ProductVerificationDto })
  @ApiNotFoundResponse(NOT_FOUND)
  setInvoice(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(billPipe()) file: FileToUpload,
  ) {
    return this.verifications.setInvoice(user, id, file);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('product_verifications:delete')
  @ApiOperation({ summary: 'Delete the request and its file' })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.verifications.remove(id);
  }
}
