import { Module } from '@nestjs/common';
import { AfterSalesModule } from '../after-sales/after-sales.module.js';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PreOwnedModule } from '../pre-owned/pre-owned.module.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { CustomerGuard } from './customer.js';
import { CustomerAccounts } from './customer-accounts.service.js';
import { CustomerCodes } from './customer-codes.service.js';
import { CustomerSessions } from './customer-sessions.service.js';
import {
  CustomerPromotionsController,
  StorefrontPromotionsController,
} from './promotions.controllers.js';
import { Shop } from './shop.service.js';
import { SocialVerifier } from './social-verifier.service.js';
import {
  CustomerAuthController,
  CustomerController,
  PaymentReturnsController,
  StorefrontController,
} from './storefront.controllers.js';
import { CUSTOMER_CODE_EMAIL } from './storefront.mail.js';

/**
 * What the shop's website calls (replaces tekzo-api): customer accounts,
 * cart, checkout, orders, promotions, used devices and forms. Products and
 * content come with step 27.
 */
@Module({
  imports: [
    EmailTemplatesModule.forFeature([CUSTOMER_CODE_EMAIL]),
    OrdersModule,
    AfterSalesModule,
    PreOwnedModule,
    PromotionsModule,
  ],
  controllers: [
    CustomerAuthController,
    CustomerController,
    StorefrontController,
    PaymentReturnsController,
    StorefrontPromotionsController,
    CustomerPromotionsController,
  ],
  providers: [
    CustomerAccounts,
    CustomerSessions,
    CustomerCodes,
    CustomerGuard,
    SocialVerifier,
    Shop,
  ],
})
export class StorefrontModule {}
