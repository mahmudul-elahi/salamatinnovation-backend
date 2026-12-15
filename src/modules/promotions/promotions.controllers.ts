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
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import {
  CouponDto,
  CouponListDto,
  CouponQueryDto,
  CouponUseListDto,
  CreateCouponDto,
  UpdateCouponDto,
} from './dto/coupon.dto.js';
import {
  CreateEmiBankDto,
  EmiBankDto,
  EmiBankListDto,
  UpdateEmiBankDto,
} from './dto/emi.dto.js';
import {
  CreateEliteTierDto,
  EliteTierDto,
  EliteTierListDto,
  LoyaltyDto,
  UpdateEliteTierDto,
} from './dto/loyalty.dto.js';
import {
  CreateOfferDto,
  OfferDetailDto,
  OfferListDto,
  OfferQueryDto,
  UpdateOfferDto,
} from './dto/offer.dto.js';
import { CouponsService } from './services/coupons.service.js';
import {
  EliteTiersService,
  TIER_IMAGES,
} from './services/elite-tiers.service.js';
import { EmiBanksService } from './services/emi-banks.service.js';
import { LoyaltyService } from './services/loyalty.service.js';
import { OffersService } from './services/offers.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

@ApiTags('Coupons')
@ApiBearerAuth()
@Controller('coupons')
export class CouponsController {
  constructor(private readonly coupons: CouponsService) {}

  @Get()
  @RequirePermissions('coupons:read')
  @ApiOperation({ summary: 'List coupons', description: 'Search by code.' })
  @ApiOkResponse({ type: CouponListDto })
  list(@Query() query: CouponQueryDto) {
    return this.coupons.list(query);
  }

  @Get(':id')
  @RequirePermissions('coupons:read')
  @ApiOperation({ summary: 'Get one coupon' })
  @ApiOkResponse({ type: CouponDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.coupons.findById(id);
  }

  @Get(':id/uses')
  @RequirePermissions('coupons:read')
  @ApiOperation({ summary: 'The orders and sales that used it, newest first' })
  @ApiOkResponse({ type: CouponUseListDto })
  uses(@Param('id', ParseUUIDPipe) id: string, @Query() query: PaginationDto) {
    return this.coupons.uses(id, query);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('coupons:write')
  @ApiOperation({ summary: 'Add a coupon' })
  @ApiCreatedResponse({ type: CouponDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse({ description: 'The code is taken.' })
  create(@Body() dto: CreateCouponDto) {
    return this.coupons.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('coupons:write')
  @ApiOperation({
    summary: 'Change a coupon, or switch it off (isActive)',
    description:
      'Once used, its code, discount, minimum and products stay as they are.',
  })
  @ApiOkResponse({ type: CouponDto })
  @ApiConflictResponse({ description: 'The code is taken, or it was used.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCouponDto) {
    return this.coupons.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('coupons:delete')
  @ApiOperation({ summary: 'Delete a coupon nobody used' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'It was used; switch it off instead.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.coupons.remove(id);
  }
}

@ApiTags('Offers')
@ApiBearerAuth()
@Controller('offers')
export class OffersController {
  constructor(private readonly offers: OffersService) {}

  @Get()
  @RequirePermissions('offers:read')
  @ApiOperation({ summary: 'List offers, newest start first' })
  @ApiOkResponse({ type: OfferListDto })
  list(@Query() query: OfferQueryDto) {
    return this.offers.list(query);
  }

  @Get(':id')
  @RequirePermissions('offers:read')
  @ApiOperation({ summary: 'Get one offer with its products' })
  @ApiOkResponse({ type: OfferDetailDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.offers.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('offers:write')
  @ApiOperation({
    summary: 'Add an offer with its products',
    description:
      'While it runs, its prices hold online and at the counter (dealer and B2B prices stay).',
  })
  @ApiCreatedResponse({ type: OfferDetailDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse({ description: 'The slug is taken.' })
  create(@Body() dto: CreateOfferDto) {
    return this.offers.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('offers:write')
  @ApiOperation({ summary: 'Change an offer; items replace the ones it has' })
  @ApiOkResponse({ type: OfferDetailDto })
  @ApiConflictResponse({ description: 'The slug is taken.' })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateOfferDto) {
    return this.offers.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('offers:delete')
  @ApiOperation({ summary: 'Delete an offer; orders keep their prices' })
  @ApiNoContentResponse()
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.offers.remove(id);
  }

  @Put(':id/banner')
  @RequirePermissions('offers:write')
  @PublicImageUpload('The banner')
  @ApiOperation({ summary: 'Upload the banner' })
  @ApiOkResponse({ type: OfferDetailDto })
  setBanner(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.offers.setBanner(id, file.buffer);
  }

  @Delete(':id/banner')
  @RequirePermissions('offers:write')
  @ApiOperation({ summary: 'Remove the banner' })
  @ApiOkResponse({ type: OfferDetailDto })
  removeBanner(@Param('id', ParseUUIDPipe) id: string) {
    return this.offers.setBanner(id, null);
  }
}

const TIER_IMAGE = { name: 'key', enum: Object.keys(TIER_IMAGES) };

@ApiTags('Elite tiers')
@ApiBearerAuth()
@Controller('elite-tiers')
export class EliteTiersController {
  constructor(private readonly tiers: EliteTiersService) {}

  @Get()
  @RequirePermissions('elites:read')
  @ApiOperation({ summary: 'List the tiers, lowest first' })
  @ApiOkResponse({ type: EliteTierListDto })
  async list() {
    return { items: await this.tiers.list() };
  }

  @Get(':id')
  @RequirePermissions('elites:read')
  @ApiOperation({ summary: 'Get one tier' })
  @ApiOkResponse({ type: EliteTierDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.tiers.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('elites:write')
  @ApiOperation({ summary: 'Add a tier' })
  @ApiCreatedResponse({ type: EliteTierDto })
  @ApiConflictResponse({ description: 'The name or points are taken.' })
  create(@Body() dto: CreateEliteTierDto) {
    return this.tiers.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('elites:write')
  @ApiOperation({ summary: 'Change a tier' })
  @ApiOkResponse({ type: EliteTierDto })
  @ApiConflictResponse({ description: 'The name or points are taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEliteTierDto,
  ) {
    return this.tiers.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('elites:delete')
  @ApiOperation({ summary: 'Delete a tier; customers keep their points' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'Coupons are for its members.' })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.tiers.remove(id);
  }

  @Put(':id/images/:key')
  @RequirePermissions('elites:write')
  @ApiParam(TIER_IMAGE)
  @PublicImageUpload('The image')
  @ApiOperation({ summary: 'Upload the logo or banner' })
  @ApiOkResponse({ type: EliteTierDto })
  setImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.tiers.setImage(id, key, file.buffer);
  }

  @Delete(':id/images/:key')
  @RequirePermissions('elites:write')
  @ApiParam(TIER_IMAGE)
  @ApiOperation({ summary: 'Remove the logo or banner' })
  @ApiOkResponse({ type: EliteTierDto })
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('key') key: string,
  ) {
    return this.tiers.setImage(id, key, null);
  }
}

@ApiTags('EMI banks')
@ApiBearerAuth()
@Controller('emi-banks')
export class EmiBanksController {
  constructor(private readonly banks: EmiBanksService) {}

  @Get()
  @RequirePermissions('emi_banks:read')
  @ApiOperation({ summary: 'List EMI banks with their tenures' })
  @ApiOkResponse({ type: EmiBankListDto })
  async list() {
    return { items: await this.banks.list() };
  }

  @Get(':id')
  @RequirePermissions('emi_banks:read')
  @ApiOperation({ summary: 'Get one EMI bank' })
  @ApiOkResponse({ type: EmiBankDto })
  @ApiNotFoundResponse()
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.banks.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('emi_banks:write')
  @ApiOperation({ summary: 'Add an EMI bank' })
  @ApiCreatedResponse({ type: EmiBankDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  create(@Body() dto: CreateEmiBankDto) {
    return this.banks.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('emi_banks:write')
  @ApiOperation({ summary: 'Change an EMI bank' })
  @ApiOkResponse({ type: EmiBankDto })
  @ApiConflictResponse({ description: 'The name is taken.' })
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmiBankDto,
  ) {
    return this.banks.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('emi_banks:delete')
  @ApiOperation({ summary: 'Delete an EMI bank' })
  @ApiNoContentResponse()
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.banks.remove(id);
  }

  @Put(':id/logo')
  @RequirePermissions('emi_banks:write')
  @PublicImageUpload('The logo')
  @ApiOperation({ summary: 'Upload the logo' })
  @ApiOkResponse({ type: EmiBankDto })
  setLogo(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.banks.setLogo(id, file.buffer);
  }

  @Delete(':id/logo')
  @RequirePermissions('emi_banks:write')
  @ApiOperation({ summary: 'Remove the logo' })
  @ApiOkResponse({ type: EmiBankDto })
  removeLogo(@Param('id', ParseUUIDPipe) id: string) {
    return this.banks.setLogo(id, null);
  }
}

@ApiTags('Contacts')
@ApiBearerAuth()
@Controller('contacts/:id/loyalty')
export class ContactLoyaltyController {
  constructor(private readonly loyalty: LoyaltyService) {}

  @Get()
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: "A contact's points, tier and how they came" })
  @ApiOkResponse({ type: LoyaltyDto })
  @ApiNotFoundResponse()
  get(
    @Param('id', ParseUUIDPipe) contactId: string,
    @Query() query: PaginationDto,
  ) {
    return this.loyalty.history({ contactId }, query);
  }
}
