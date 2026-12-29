import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/public.decorator.js';
import { ShopPaginationDto } from '../../common/pagination/pagination.dto.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import { ApplicantsService } from '../cms/applicants.service.js';
import { ContactMessagesService } from '../cms/contact-messages.service.js';
import { listOf } from '../cms/content.controller.js';
import {
  CareerDto,
  NewsDto,
  OutletDto,
  SitePageDto,
  SiteVlogDto,
} from '../cms/dto/content.dto.js';
import { ApplyForJobDto, SendMessageDto } from '../cms/dto/inbox.dto.js';
import {
  MyReviewDto,
  MyReviewListDto,
  ReviewableItemListDto,
  SaveMyReviewDto,
  ShopReviewListDto,
} from '../cms/dto/reviews.dto.js';
import { ReviewsService } from '../cms/reviews.service.js';
import {
  BrandCardListDto,
  CatalogueQueryDto,
  CategoryNodeListDto,
  ProductCardListDto,
  ProductSlugListDto,
  RefurbishedQueryDto,
  ShopBrandDto,
  ShopCategoryDto,
  ShopProductDto,
  ShowcaseDto,
  StoreQueryDto,
} from './catalogue/catalogue.dto.js';
import { Catalogue } from './catalogue/catalogue.service.js';
import {
  BlogCardListDto,
  BlogQueryDto,
  JobApplicationFormDto,
  SiteBlogCategoryListDto,
  SiteBlogPostDto,
  SiteFaqListDto,
  SiteHappyCustomerListDto,
  SitePageQueryDto,
  SitePopupDto,
  SitePressListDto,
  SiteReelListDto,
  SiteSliderListDto,
  SiteTeamListDto,
  SliderQueryDto,
  StorePageQueryDto,
} from './content.dto.js';
import { type Customer, CurrentCustomer, CustomerGuard } from './customer.js';
import { SiteContent } from './site-content.service.js';
import { PUBLIC_THROTTLE, VIEW_THROTTLE } from './storefront.constants.js';

const CV_BYTES = 2 * 1024 * 1024;

@ApiTags('Storefront: products')
@Public()
@Controller('storefront')
export class CatalogueController {
  constructor(private readonly catalogue: Catalogue) {}

  @Get('products')
  @ApiOperation({
    summary: 'Products, filtered and searched',
    description:
      'Search finds names, codes, brands, categories and tags, and forgives typing mistakes.',
  })
  @ApiOkResponse({ type: ProductCardListDto })
  @ApiNotFoundResponse({ description: 'No such category.' })
  list(@Query() query: CatalogueQueryDto) {
    return this.catalogue.list(query);
  }

  @Get('products/slugs')
  @ApiOperation({ summary: 'Every product page, for the sitemap' })
  @ApiOkResponse({ type: ProductSlugListDto })
  async slugs() {
    return { items: await this.catalogue.slugs() };
  }

  @Get('products/:slug')
  @ApiOperation({ summary: 'A product page' })
  @ApiOkResponse({ type: ShopProductDto })
  @ApiNotFoundResponse()
  product(@Param('slug') slug: string, @Query() { store }: StoreQueryDto) {
    return this.catalogue.product(slug, store);
  }

  @Get('products/:slug/reviews')
  @ApiOperation({ summary: 'Approved reviews of a product' })
  @ApiOkResponse({ type: ShopReviewListDto })
  @ApiNotFoundResponse()
  reviews(@Param('slug') slug: string, @Query() query: ShopPaginationDto) {
    return this.catalogue.productReviews(slug, query);
  }

  @Get('categories')
  @ApiOperation({ summary: 'The category tree' })
  @ApiOkResponse({ type: CategoryNodeListDto })
  async tree() {
    return { items: await this.catalogue.tree() };
  }

  @Get('categories/showcase')
  @ApiOperation({ summary: 'Top categories with two products each' })
  @ApiOkResponse({ type: ShowcaseDto })
  async showcase() {
    return { items: await this.catalogue.showcase() };
  }

  @Get('categories/:slug')
  @ApiOperation({
    summary: 'A category page',
    description: 'Its products: GET products?category=slug.',
  })
  @ApiOkResponse({ type: ShopCategoryDto })
  @ApiNotFoundResponse()
  category(@Param('slug') slug: string, @Query() { store }: StoreQueryDto) {
    return this.catalogue.category(slug, store);
  }

  @Get('brands')
  @ApiOperation({ summary: 'Brands' })
  @ApiOkResponse({ type: BrandCardListDto })
  async brands(@Query() { isRefurbished }: RefurbishedQueryDto) {
    return { items: await this.catalogue.brands(isRefurbished) };
  }

  @Get('brands/:slug')
  @ApiOperation({
    summary: 'A brand page',
    description: 'Its products: GET products?brand=slug.',
  })
  @ApiOkResponse({ type: ShopBrandDto })
  @ApiNotFoundResponse()
  brand(@Param('slug') slug: string, @Query() { store }: StoreQueryDto) {
    return this.catalogue.brand(slug, store);
  }
}

@ApiTags('Storefront: content')
@Public()
@Controller('storefront')
export class SiteContentController {
  constructor(
    private readonly site: SiteContent,
    private readonly applicants: ApplicantsService,
    private readonly messages: ContactMessagesService,
  ) {}

  @Get('sliders')
  @ApiOperation({ summary: 'Sliders and banners' })
  @ApiOkResponse({ type: SiteSliderListDto })
  sliders(@Query() query: SliderQueryDto) {
    return this.site.sliders(query.store, query.placement);
  }

  @Get('popup')
  @ApiOperation({ summary: 'The popup to show, if any' })
  @ApiOkResponse({ type: SitePopupDto })
  popup() {
    return this.site.popup();
  }

  @Get('reels')
  @ApiOperation({ summary: 'Product reels, newest first' })
  @ApiOkResponse({ type: SiteReelListDto })
  reels() {
    return this.site.reels();
  }

  @Get('faqs')
  @ApiOperation({ summary: 'FAQs with their category' })
  @ApiOkResponse({ type: SiteFaqListDto })
  faqs(@Query() { store }: StoreQueryDto) {
    return this.site.faqs(store);
  }

  @Post('faqs/:id/view')
  @HttpCode(204)
  @Throttle(VIEW_THROTTLE)
  @ApiOperation({
    summary: 'Count a view of an FAQ',
    description: 'Call it when a visitor opens the answer.',
  })
  @ApiNoContentResponse()
  faqViewed(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.site.faqViewed(id);
  }

  @Get('news')
  @ApiOperation({ summary: 'News' })
  @ApiOkResponse({ type: listOf(NewsDto) })
  news(@Query() query: StorePageQueryDto) {
    return this.site.news(query);
  }

  @Get('news/:slug')
  @ApiOperation({ summary: 'One news post' })
  @ApiOkResponse({ type: NewsDto })
  @ApiNotFoundResponse()
  newsPost(@Param('slug') slug: string) {
    return this.site.newsPost(slug);
  }

  @Get('blog/posts')
  @ApiOperation({ summary: 'Blog posts: pinned first, then the newest' })
  @ApiOkResponse({ type: BlogCardListDto })
  posts(@Query() query: BlogQueryDto) {
    return this.site.posts(query);
  }

  @Get('blog/posts/:slug')
  @ApiOperation({ summary: 'One post, with others of its category' })
  @ApiOkResponse({ type: SiteBlogPostDto })
  @ApiNotFoundResponse()
  post(@Param('slug') slug: string) {
    return this.site.post(slug);
  }

  @Get('blog/categories')
  @ApiOperation({ summary: 'Blog categories' })
  @ApiOkResponse({ type: SiteBlogCategoryListDto })
  blogCategories() {
    return this.site.blogCategories();
  }

  @Get('team')
  @ApiOperation({ summary: 'The team' })
  @ApiOkResponse({ type: SiteTeamListDto })
  team(@Query() { store }: StoreQueryDto) {
    return this.site.team(store);
  }

  @Get('outlets')
  @ApiOperation({ summary: 'Our shops' })
  @ApiOkResponse({ type: listOf(OutletDto) })
  outlets(@Query() query: ShopPaginationDto) {
    return this.site.outlets(query);
  }

  @Get('outlets/:slug')
  @ApiOperation({ summary: 'One shop' })
  @ApiOkResponse({ type: OutletDto })
  @ApiNotFoundResponse()
  outlet(@Param('slug') slug: string) {
    return this.site.outlet(slug);
  }

  @Get('careers')
  @ApiOperation({ summary: 'Job openings' })
  @ApiOkResponse({ type: listOf(CareerDto) })
  careers(@Query() query: ShopPaginationDto) {
    return this.site.careers(query);
  }

  @Get('careers/:slug')
  @ApiOperation({ summary: 'One job opening' })
  @ApiOkResponse({ type: CareerDto })
  @ApiNotFoundResponse()
  career(@Param('slug') slug: string) {
    return this.site.career(slug);
  }

  @Post('careers/:slug/applications')
  @HttpCode(204)
  @Throttle(PUBLIC_THROTTLE)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'cv', maxCount: 1 },
        { name: 'photo', maxCount: 1 },
      ],
      { limits: { fileSize: CV_BYTES, files: 2 } },
    ),
  )
  @ApiOperation({ summary: 'Apply for a job' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({ type: JobApplicationFormDto })
  @ApiNoContentResponse()
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: 'The deadline has passed.' })
  async apply(
    @Param('slug') slug: string,
    @Body() dto: ApplyForJobDto,
    @UploadedFiles()
    files: { cv?: FileToUpload[]; photo?: FileToUpload[] } | undefined,
  ): Promise<void> {
    const cv = files?.cv?.[0];
    if (!cv) throw new BadRequestException('cv is required.');
    await this.applicants.apply(slug, dto, cv, files.photo?.[0]);
  }

  @Get('happy-customers')
  @ApiOperation({ summary: 'What customers say about us' })
  @ApiOkResponse({ type: SiteHappyCustomerListDto })
  happyCustomers() {
    return this.site.happyCustomers();
  }

  @Get('press')
  @ApiOperation({ summary: 'Press coverage' })
  @ApiOkResponse({ type: SitePressListDto })
  press() {
    return this.site.press();
  }

  @Get('vlogs')
  @ApiOperation({ summary: 'Vlogs' })
  @ApiOkResponse({ type: listOf(SiteVlogDto) })
  vlogs(@Query() query: ShopPaginationDto) {
    return this.site.vlogs(query);
  }

  @Get('pages/:slug')
  @ApiOperation({ summary: "A store's page with its blocks" })
  @ApiOkResponse({ type: SitePageDto })
  @ApiNotFoundResponse()
  page(@Param('slug') slug: string, @Query() { store }: SitePageQueryDto) {
    return this.site.page(slug, store);
  }

  @Post('contact-messages')
  @HttpCode(204)
  @Throttle(PUBLIC_THROTTLE)
  @ApiOperation({ summary: 'The contact form' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse()
  send(@Body() dto: SendMessageDto): Promise<void> {
    return this.messages.send(dto);
  }
}

@ApiTags('Storefront: my reviews')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: 'Not signed in.' })
@Public()
@UseGuards(CustomerGuard)
@Controller('storefront/me')
export class CustomerReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get('delivered-items')
  @ApiOperation({ summary: 'What I received, with my review of it' })
  @ApiOkResponse({ type: ReviewableItemListDto })
  items(
    @CurrentCustomer() { id }: Customer,
    @Query() query: ShopPaginationDto,
  ) {
    return this.reviews.reviewable(id, query);
  }

  @Get('reviews')
  @ApiOperation({ summary: 'My reviews' })
  @ApiOkResponse({ type: MyReviewListDto })
  mine(@CurrentCustomer() { id }: Customer, @Query() query: ShopPaginationDto) {
    return this.reviews.mine(id, query);
  }

  @Put('reviews/:orderItemId')
  @ApiOperation({
    summary: 'Write or change my review of something I received',
    description: 'Shown once staff approve it, again after each change.',
  })
  @ApiOkResponse({ type: MyReviewDto })
  @ApiNotFoundResponse({ description: 'Not mine, or not delivered yet.' })
  save(
    @CurrentCustomer() customer: Customer,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @Body() dto: SaveMyReviewDto,
  ) {
    return this.reviews.save(customer, orderItemId, dto);
  }

  @Delete('reviews/:orderItemId')
  @HttpCode(204)
  @ApiOperation({ summary: 'Delete my review' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  remove(
    @CurrentCustomer() { id }: Customer,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
  ): Promise<void> {
    return this.reviews.removeMine(id, orderItemId);
  }

  @Post('reviews/:orderItemId/images')
  @PublicImageUpload('A photo of what I bought')
  @ApiOperation({ summary: 'Add a photo, at most 4' })
  @ApiCreatedResponse({ type: MyReviewDto })
  @ApiNotFoundResponse()
  addImage(
    @CurrentCustomer() { id }: Customer,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.reviews.addImage(id, orderItemId, file.buffer);
  }

  @Delete('reviews/:orderItemId/images/:imageId')
  @ApiOperation({ summary: 'Remove a photo' })
  @ApiOkResponse({ type: MyReviewDto })
  @ApiNotFoundResponse()
  removeImage(
    @CurrentCustomer() { id }: Customer,
    @Param('orderItemId', ParseUUIDPipe) orderItemId: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.reviews.removeImage(id, orderItemId, imageId);
  }
}
