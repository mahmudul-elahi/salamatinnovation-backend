import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { ApplicantsService } from './applicants.service.js';
import {
  ApplicantsController,
  ContactMessagesController,
  ContactReviewsController,
  ContentExtrasController,
  ReviewsController,
} from './cms.controllers.js';
import { ContactMessagesService } from './contact-messages.service.js';
import { ContentExtras } from './content-extras.service.js';
import { contentController } from './content.controller.js';
import { ContentService } from './content.service.js';
import { CONTENT } from './definitions.js';
import { WEBSITE_REFRESH_QUEUE } from './refresh/refresh.js';
import { WebsiteRefresh } from './refresh/website-refresh.service.js';
import { ReviewsService } from './reviews.service.js';

/**
 * What staff edit for the website (step 27): pages, sliders, blog, outlets,
 * careers and so on, one definition each (definitions.ts), plus reviews,
 * applicants and messages. The storefront module shows it.
 */
@Module({
  imports: [
    AccountingModule,
    BullModule.registerQueue({ name: WEBSITE_REFRESH_QUEUE }),
  ],
  controllers: [
    // Before careers/:id.
    ApplicantsController,
    ContentExtrasController,
    ReviewsController,
    ContactReviewsController,
    ContactMessagesController,
    ...CONTENT.map(contentController),
  ],
  providers: [
    ContentService,
    ContentExtras,
    ReviewsService,
    ApplicantsService,
    ContactMessagesService,
    WebsiteRefresh,
  ],
  exports: [
    WebsiteRefresh,
    ContentService,
    ReviewsService,
    ApplicantsService,
    ContactMessagesService,
  ],
})
export class CmsModule {}
