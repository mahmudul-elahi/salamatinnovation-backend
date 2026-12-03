import { Module } from '@nestjs/common';
import { ContactDetailsService } from './contact-details.service.js';
import { ContactProfileTimeline } from './contact-profile.timeline.js';
import { ContactTimelineRegistry } from './contact-timeline.js';
import { ContactTimelineService } from './contact-timeline.service.js';
import { ContactsImportService } from './contacts-import.service.js';
import { ContactsListDocument } from './contacts-list.document.js';
import { ContactsController } from './contacts.controller.js';
import { ContactsLookups } from './contacts.lookups.js';
import { ContactsService } from './contacts.service.js';
import { PartyFilesService } from './party-files.service.js';

/**
 * Customers, suppliers and used-device sellers (one contact per phone, with
 * roles), their documents, saved addresses and timeline. Other modules add
 * timeline sources through ContactTimelineRegistry.
 */
@Module({
  controllers: [ContactsController],
  providers: [
    ContactsService,
    ContactDetailsService,
    ContactTimelineRegistry,
    ContactTimelineService,
    ContactProfileTimeline,
    ContactsImportService,
    ContactsListDocument,
    ContactsLookups,
    PartyFilesService,
  ],
  exports: [ContactsService, ContactTimelineRegistry, PartyFilesService],
})
export class ContactsModule {}
