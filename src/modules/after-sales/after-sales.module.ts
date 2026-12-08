import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import {
  ProductVerificationsController,
  WarrantyClaimsController,
  WarrantyPoliciesController,
  WarrantyRequestsController,
} from './after-sales.controllers.js';
import { AttachmentsService } from './services/attachments.service.js';
import { ProductVerificationsService } from './services/product-verifications.service.js';
import { WarrantyClaimsService } from './services/warranty-claims.service.js';
import { WarrantyPoliciesService } from './services/warranty-policies.service.js';
import { WarrantyRequestsService } from './services/warranty-requests.service.js';

/**
 * Warranty policies, requests and claims, and product verification (step
 * 19). The storefront module serves the public forms.
 */
@Module({
  imports: [AccountingModule],
  controllers: [
    WarrantyPoliciesController,
    WarrantyRequestsController,
    WarrantyClaimsController,
    ProductVerificationsController,
  ],
  providers: [
    AttachmentsService,
    WarrantyPoliciesService,
    WarrantyRequestsService,
    WarrantyClaimsService,
    ProductVerificationsService,
  ],
  exports: [WarrantyRequestsService, ProductVerificationsService],
})
export class AfterSalesModule {}
