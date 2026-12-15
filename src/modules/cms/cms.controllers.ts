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
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import { ApplicantsService } from './applicants.service.js';
import { ContactMessagesService } from './contact-messages.service.js';
import { ContentExtras } from './content-extras.service.js';
import {
  OutletDto,
  PageBlocksDto,
  PinnedOrderDto,
  SavePageBlocksDto,
} from './dto/content.dto.js';
import {
  ApplicantDetailDto,
  ApplicantDto,
  ApplicantListDto,
  ApplicantQueryDto,
  ContactMessageDto,
  ContactMessageListDto,
  MessageQueryDto,
  UpdateApplicantDto,
} from './dto/inbox.dto.js';
import {
  CreateReviewDto,
  ReviewDto,
  ReviewListDto,
  ReviewQueryDto,
  ReviewSummaryDto,
  UpdateReviewDto,
} from './dto/reviews.dto.js';
import { ReviewsService } from './reviews.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

/** The rest of the content routes: see contentController(). */
@ApiBearerAuth()
@Controller('cms')
export class ContentExtrasController {
  constructor(private readonly extras: ContentExtras) {}

  @Get('pages/:id/blocks')
  @RequirePermissions('pages:read')
  @ApiTags('Website: pages')
  @ApiOperation({ summary: "A page's blocks" })
  @ApiOkResponse({ type: PageBlocksDto })
  @ApiNotFoundResponse()
  blocks(@Param('id', ParseUUIDPipe) id: string) {
    return this.extras.blocks(id);
  }

  @Put('pages/:id/blocks')
  @RequirePermissions('pages:write')
  @ApiTags('Website: pages')
  @ApiOperation({ summary: 'Save all blocks of a page' })
  @ApiOkResponse({ type: PageBlocksDto })
  @ApiBadRequestResponse({ description: 'Says which block is wrong.' })
  @ApiNotFoundResponse()
  saveBlocks(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SavePageBlocksDto,
  ) {
    return this.extras.saveBlocks(id, dto.blocks);
  }

  @Put('blog-posts/pinned-order')
  @HttpCode(204)
  @RequirePermissions('blog_posts:write')
  @ApiTags('Website: blog')
  @ApiOperation({ summary: 'Order the pinned posts' })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'Not every pinned post, once.' })
  orderPinned(@Body() dto: PinnedOrderDto) {
    return this.extras.orderPinned(dto.ids);
  }

  @Post('outlets/:id/gallery')
  @IdempotentRoute()
  @RequirePermissions('outlets:write')
  @ApiTags('Website: content')
  @ApiOperation({ summary: 'Add an image to an outlet, at most 20' })
  @PublicImageUpload('An image of the outlet')
  @ApiCreatedResponse({ type: OutletDto })
  @ApiNotFoundResponse()
  addImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.extras.addOutletImage(id, file.buffer);
  }

  @Delete('outlets/:id/gallery/:imageId')
  @RequirePermissions('outlets:write')
  @ApiTags('Website: content')
  @ApiOperation({ summary: 'Remove an image of an outlet' })
  @ApiOkResponse({ type: OutletDto })
  @ApiNotFoundResponse()
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.extras.removeOutletImage(id, imageId);
  }
}

@ApiTags('Website: reviews')
@ApiBearerAuth()
@Controller('cms/reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @RequirePermissions('reviews:read')
  @ApiOperation({
    summary: 'List reviews',
    description: 'Search matches the customer, product and comment.',
  })
  @ApiOkResponse({ type: ReviewListDto })
  list(@Query() query: ReviewQueryDto) {
    return this.reviews.list(query);
  }

  @Get('summary')
  @RequirePermissions('reviews:read')
  @ApiOperation({
    summary: 'Average and stars of approved reviews, counts by status',
  })
  @ApiOkResponse({ type: ReviewSummaryDto })
  summary() {
    return this.reviews.summary();
  }

  @Get(':id')
  @RequirePermissions('reviews:read')
  @ApiOperation({ summary: 'Get a review' })
  @ApiOkResponse({ type: ReviewDto })
  @ApiNotFoundResponse()
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.findById(id);
  }

  @Post()
  @IdempotentRoute()
  @RequirePermissions('reviews:write')
  @ApiOperation({
    summary: 'Type in a review a customer gave in the shop',
    description: 'Marked as a staff entry, never as a verified buyer.',
  })
  @ApiCreatedResponse({ type: ReviewDto })
  @ApiBadRequestResponse()
  create(@Body() dto: CreateReviewDto) {
    return this.reviews.create(dto);
  }

  @Patch(':id')
  @RequirePermissions('reviews:write')
  @ApiOperation({ summary: 'Approve, hide or reply to a review' })
  @ApiOkResponse({ type: ReviewDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description: "A customer's own name, stars and words can't be changed.",
  })
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateReviewDto) {
    return this.reviews.update(id, dto);
  }

  @Post(':id/images')
  @IdempotentRoute()
  @RequirePermissions('reviews:write')
  @PublicImageUpload('A photo for a review typed in by staff')
  @ApiOperation({
    summary: 'Add a photo to a staff-entered review, at most 4',
    description: "A customer's own review keeps the photos they sent (409).",
  })
  @ApiCreatedResponse({ type: ReviewDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({
    description: "Already 4 photos, or a customer's own review.",
  })
  addImage(
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.reviews.addStaffImage(id, file.buffer);
  }

  @Delete(':id/images/:imageId')
  @RequirePermissions('reviews:write')
  @ApiOperation({ summary: 'Remove a photo from a staff-entered review' })
  @ApiOkResponse({ type: ReviewDto })
  @ApiNotFoundResponse()
  @ApiConflictResponse({ description: "A customer's own review." })
  removeImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('imageId', ParseUUIDPipe) imageId: string,
  ) {
    return this.reviews.removeStaffImage(id, imageId);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('reviews:delete')
  @ApiOperation({ summary: 'Delete a review' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.reviews.remove(id);
  }
}

@ApiTags('Contacts')
@ApiBearerAuth()
@Controller('contacts/:id/reviews')
export class ContactReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @RequirePermissions('online_customers:read')
  @ApiOperation({ summary: 'Reviews a contact wrote' })
  @ApiOkResponse({ type: ReviewListDto })
  list(
    @Param('id', ParseUUIDPipe) contactId: string,
    @Query() query: ReviewQueryDto,
  ) {
    return this.reviews.list(query, contactId);
  }
}

@ApiTags('Website: careers')
@ApiBearerAuth()
@Controller('careers/applicants')
export class ApplicantsController {
  constructor(private readonly applicants: ApplicantsService) {}

  @Get()
  @RequirePermissions('careers:read')
  @ApiOperation({ summary: 'List applicants' })
  @ApiOkResponse({ type: ApplicantListDto })
  list(@Query() query: ApplicantQueryDto) {
    return this.applicants.list(query);
  }

  @Get(':id')
  @RequirePermissions('careers:read')
  @ApiOperation({ summary: 'An applicant, with links to the CV and photo' })
  @ApiOkResponse({ type: ApplicantDetailDto })
  @ApiNotFoundResponse()
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicants.findById(id);
  }

  @Patch(':id')
  @RequirePermissions('careers:write')
  @ApiOperation({ summary: 'Shortlist or reject an applicant' })
  @ApiOkResponse({ type: ApplicantDto })
  @ApiNotFoundResponse()
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateApplicantDto,
  ) {
    return this.applicants.update(id, dto);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('careers:delete')
  @ApiOperation({ summary: 'Delete an applicant and their files' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.applicants.remove(id);
  }
}

@ApiTags('Website: messages')
@ApiBearerAuth()
@Controller('cms/contact-messages')
export class ContactMessagesController {
  constructor(private readonly messages: ContactMessagesService) {}

  @Get()
  @RequirePermissions('contact_messages:read')
  @ApiOperation({ summary: "List messages from the website's contact form" })
  @ApiOkResponse({ type: ContactMessageListDto })
  list(@Query() query: MessageQueryDto) {
    return this.messages.list(query);
  }

  @Post(':id/read')
  @HttpCode(200)
  @RequirePermissions('contact_messages:write')
  @ApiOperation({ summary: 'Mark a message read' })
  @ApiOkResponse({ type: ContactMessageDto })
  @ApiNotFoundResponse()
  read(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.markRead(id);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('contact_messages:delete')
  @ApiOperation({ summary: 'Delete a message' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse()
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.messages.remove(id);
  }
}
