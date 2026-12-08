import { Module } from '@nestjs/common';
import {
  ContactSellRequestsController,
  PreOwnedController,
  SellRequestsController,
} from './pre-owned.controllers.js';
import { PreOwnedService } from './pre-owned.service.js';
import { SellRequestsService } from './sell-requests.service.js';

/** Used devices we sell, and those customers offer us (step 26). */
@Module({
  controllers: [
    PreOwnedController,
    SellRequestsController,
    ContactSellRequestsController,
  ],
  providers: [PreOwnedService, SellRequestsService],
  exports: [PreOwnedService, SellRequestsService],
})
export class PreOwnedModule {}
