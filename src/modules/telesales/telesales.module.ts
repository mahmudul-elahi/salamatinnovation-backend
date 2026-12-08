import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { TelesaleResultsService } from './telesale-results.service.js';
import {
  TelesaleResultsController,
  TelesalesController,
} from './telesales.controllers.js';
import { TelesalesLinks } from './telesales.links.js';
import { TelesalesService } from './telesales.service.js';

/** Calls of the telesales team and their results. */
@Module({
  imports: [ContactsModule],
  controllers: [TelesalesController, TelesaleResultsController],
  providers: [TelesalesService, TelesaleResultsService, TelesalesLinks],
})
export class TelesalesModule {}
