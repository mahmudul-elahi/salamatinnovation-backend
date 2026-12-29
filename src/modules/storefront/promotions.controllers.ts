import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseEnumPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { OfferType } from '@prisma/client';
import { Public } from '../../common/decorators/public.decorator.js';
import { ShopPaginationDto } from '../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import {
  PreOwnedFiltersDto,
  PreOwnedModelListDto,
  PreOwnedModelPageDto,
  ShopPreOwnedDetailDto,
  ShopPreOwnedListDto,
  ShopPreOwnedQueryDto,
} from '../pre-owned/pre-owned.dto.js';
import { PreOwnedService } from '../pre-owned/pre-owned.service.js';
import {
  CreateSellRequestDto,
  SellRequestDto,
  SellRequestListDto,
  UpdateSellRequestDto,
} from '../pre-owned/sell-request.dto.js';
import { SellRequestsService } from '../pre-owned/sell-requests.service.js';
import { PublicCouponListDto } from '../promotions/dto/coupon.dto.js';
import { EmiPlanListDto, EmiQueryDto } from '../promotions/dto/emi.dto.js';
import { EliteTierListDto, LoyaltyDto } from '../promotions/dto/loyalty.dto.js';
import {
  PublicOfferDetailDto,
  PublicOfferListDto,
} from '../promotions/dto/offer.dto.js';
import { CouponsService } from '../promotions/services/coupons.service.js';
import { EliteTiersService } from '../promotions/services/elite-tiers.service.js';
import { EmiBanksService } from '../promotions/services/emi-banks.service.js';
import { LoyaltyService } from '../promotions/services/loyalty.service.js';
import { OffersService } from '../promotions/services/offers.service.js';
import { CurrentCustomer, type Customer, CustomerGuard } from './customer.js';

@ApiTags('Storefront: promotions and used devices')
@Public()
@Controller('storefront')
export class StorefrontPromotionsController {
  constructor(
    private readonly coupons: CouponsService,
    private readonly offers: OffersService,
    private readonly tiers: EliteTiersService,
    private readonly banks: EmiBanksService,
    private readonly devices: PreOwnedService,
  ) {}

  @Get('coupons')
  @ApiOperation({ summary: 'Public coupons that work today' })
  @ApiOkResponse({ type: PublicCouponListDto })
  async listCoupons() {
    return { items: await this.coupons.listPublic() };
  }

  @Get('offers')
  @ApiQuery({
    name: 'type',
    enum: OfferType,
    enumName: 'OfferType',
    required: false,
  })
  @ApiOperation({ summary: 'Offers running now (flash sales: type)' })
  @ApiOkResponse({ type: PublicOfferListDto })
  async listOffers(
    @Query('type', new ParseEnumPipe(OfferType, { optional: true }))
    type?: OfferType,
  ) {
    return { items: await this.offers.listPublic(type) };
  }

  @Get('offers/:slug')
  @ApiOperation({ summary: 'A running offer with its products' })
  @ApiOkResponse({ type: PublicOfferDetailDto })
  @ApiNotFoundResponse()
  getOffer(@Param('slug') slug: string) {
    return this.offers.findPublic(slug);
  }

  @Get('elite-tiers')
  @ApiOperation({ summary: 'The elite tiers, lowest first' })
  @ApiOkResponse({ type: EliteTierListDto })
  async listTiers() {
    return { items: await this.tiers.list() };
  }

  @Get('emi-plans')
  @ApiOperation({
    summary: 'EMI plans per bank, worked out for a price when given',
  })
  @ApiOkResponse({ type: EmiPlanListDto })
  async listPlans(@Query() { amount }: EmiQueryDto) {
    return { items: await this.banks.plans(amount) };
  }

  @Get('pre-owned')
  @ApiOperation({ summary: 'Used devices' })
  @ApiOkResponse({ type: ShopPreOwnedListDto })
  listDevices(@Query() query: ShopPreOwnedQueryDto) {
    return this.devices.shopList(query);
  }

  @Get('pre-owned/models')
  @ApiOperation({ summary: 'Products with used devices available, most first' })
  @ApiOkResponse({ type: PreOwnedModelListDto })
  listModels(@Query() query: ShopPaginationDto) {
    return this.devices.models(query);
  }

  @Get('pre-owned/models/:slug')
  @ApiOperation({
    summary: "A product's page of used devices: heading and meta tags",
    description: 'Its devices: GET pre-owned?product=slug.',
  })
  @ApiOkResponse({ type: PreOwnedModelPageDto })
  @ApiNotFoundResponse()
  getModel(@Param('slug') slug: string) {
    return this.devices.modelPage(slug);
  }

  @Get('pre-owned/filters')
  @ApiOperation({
    summary: 'Brands, categories and values (condition, storage) to filter on',
  })
  @ApiOkResponse({ type: PreOwnedFiltersDto })
  filters() {
    return this.devices.filters();
  }

  @Get('pre-owned/:id')
  @ApiOperation({ summary: 'One used device, with others like it' })
  @ApiOkResponse({ type: ShopPreOwnedDetailDto })
  @ApiNotFoundResponse()
  getDevice(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.shopDetail(id);
  }
}

@ApiTags('Storefront: promotions and used devices')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Not signed in.' })
@Public()
@UseGuards(CustomerGuard)
@Controller('storefront/me')
export class CustomerPromotionsController {
  constructor(
    private readonly loyalty: LoyaltyService,
    private readonly requests: SellRequestsService,
  ) {}

  @Get('loyalty')
  @ApiOperation({
    summary: 'My points and tier, from orders of this account',
  })
  @ApiOkResponse({ type: LoyaltyDto })
  points(
    @CurrentCustomer() { id }: Customer,
    @Query() query: ShopPaginationDto,
  ) {
    return this.loyalty.history({ accountId: id }, query);
  }

  @Get('sell-requests')
  @ApiOperation({ summary: 'Devices I offered to sell' })
  @ApiOkResponse({ type: SellRequestListDto })
  list(@CurrentCustomer() { id }: Customer, @Query() query: ShopPaginationDto) {
    return this.requests.mine(id, query);
  }

  @Post('sell-requests')
  @ApiOperation({ summary: 'Offer a device; add its photos after' })
  @ApiCreatedResponse({ type: SellRequestDto })
  @ApiConflictResponse({ description: 'Too many are waiting already.' })
  create(
    @CurrentCustomer() customer: Customer,
    @Body() dto: CreateSellRequestDto,
  ) {
    return this.requests.create(customer, dto);
  }

  @Get('sell-requests/:id')
  @ApiOperation({ summary: 'One of my requests' })
  @ApiOkResponse({ type: SellRequestDto })
  @ApiNotFoundResponse()
  get(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.requests.findMine(customer.id, id);
  }

  @Patch('sell-requests/:id')
  @ApiOperation({ summary: 'Change a request nobody answered yet' })
  @ApiOkResponse({ type: SellRequestDto })
  @ApiConflictResponse({ description: 'We are looking at it already.' })
  update(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateSellRequestDto,
  ) {
    return this.requests.update(customer.id, id, dto);
  }

  @Delete('sell-requests/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Withdraw a request nobody answered yet' })
  @ApiNoContentResponse()
  @ApiConflictResponse({ description: 'We are looking at it already.' })
  async remove(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.requests.removeMine(customer.id, id);
  }

  @Post('sell-requests/:id/images')
  @PublicImageUpload('A photo of the device')
  @ApiOperation({ summary: 'Add a photo, at most 10' })
  @ApiCreatedResponse({ type: SellRequestDto })
  addImage(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.requests.addImage(customer.id, id, file.buffer);
  }

  @Delete('sell-requests/:id/images/:imageId')
  @ApiOperation({ summary: 'Remove a photo' })
  @ApiOkResponse({ type: SellRequestDto })
  removeImage(
    @CurrentCustomer() customer: Customer,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.requests.removeImage(customer.id, id, imageId);
  }
}
