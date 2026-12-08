import { Module } from '@nestjs/common';
import { AnnouncementsService } from './announcements.service.js';
import {
  AnnouncementsController,
  EventsController,
  HolidaysController,
} from './communications.controllers.js';
import { EventsService } from './events.service.js';
import { HolidaysService } from './holidays.service.js';
import { HrAttachmentsService } from './hr-attachments.service.js';

/** Holidays, company events and announcements (step 23). */
@Module({
  controllers: [HolidaysController, EventsController, AnnouncementsController],
  providers: [
    HolidaysService,
    EventsService,
    AnnouncementsService,
    HrAttachmentsService,
  ],
  exports: [HrAttachmentsService],
})
export class CommunicationsModule {}
