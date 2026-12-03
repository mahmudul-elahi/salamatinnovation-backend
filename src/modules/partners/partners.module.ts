import { Module } from '@nestjs/common';
import { ContactsModule } from '../contacts/contacts.module.js';
import { PartnersController } from './partners.controller.js';
import { PartnersLookups } from './partners.lookups.js';
import { PartnersService } from './partners.service.js';

/**
 * Dealers, retailers, B2B buyers and franchises, and applications to become
 * one (Laravel offline_customers and partners).
 */
@Module({
  imports: [ContactsModule],
  controllers: [PartnersController],
  providers: [PartnersService, PartnersLookups],
  exports: [PartnersService],
})
export class PartnersModule {}
