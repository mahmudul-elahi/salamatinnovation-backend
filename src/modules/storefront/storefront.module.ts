import { Module } from '@nestjs/common';
import { AfterSalesModule } from '../after-sales/after-sales.module.js';
import { AccountingModule } from '../accounting/accounting.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { SmsModule } from '../../infrastructure/sms/sms.module.js';
import { CouriersModule } from '../couriers/couriers.module.js';
import { CmsModule } from '../cms/cms.module.js';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { OrdersModule } from '../orders/orders.module.js';
import { PreOwnedModule } from '../pre-owned/pre-owned.module.js';
import { ProductContentModule } from '../product-content/product-content.module.js';
import { PromotionsModule } from '../promotions/promotions.module.js';
import { Catalogue } from './catalogue/catalogue.service.js';
import {
  CatalogueController,
  CustomerReviewsController,
  SiteContentController,
} from './content.controllers.js';
import { CustomerGuard } from './customer.js';
import { CustomerAccounts } from './customer-accounts.service.js';
import { CustomerCodes } from './customer-codes.service.js';
import { CustomerSessions } from './customer-sessions.service.js';
import {
  CustomerPromotionsController,
  StorefrontPromotionsController,
} from './promotions.controllers.js';
import {
  PriceRangesController,
  StorefrontPriceRangesController,
} from './price-ranges/price-ranges.controllers.js';
import { PriceRangesService } from './price-ranges/price-ranges.service.js';
import {
  SiteSeoController,
  StorefrontSeoController,
} from './seo/site-seo.controllers.js';
import { SiteSeoService } from './seo/site-seo.service.js';
import {
  HeroCampaignsController,
  HeroExperimentsController,
  HeroTemplatesController,
  StorefrontHeroController,
} from './hero/hero.controllers.js';
import { HeroCampaignsService } from './hero/hero-campaigns.service.js';
import { HeroExperimentsService } from './hero/hero-experiments.service.js';
import { HeroTemplatesService } from './hero/hero-templates.service.js';
import { Shop } from './shop.service.js';
import { SiteContent } from './site-content.service.js';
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
 * products and search, website content, cart, checkout, orders, reviews,
 * promotions, used devices and forms.
 */
@Module({
  imports: [
    EmailTemplatesModule.forFeature([CUSTOMER_CODE_EMAIL]),
    SmsModule,
    CouriersModule,
    OrdersModule,
    AccountingModule,
    AfterSalesModule,
    CatalogModule,
    CmsModule,
    ProductContentModule,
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
    CatalogueController,
    SiteContentController,
    CustomerReviewsController,
    PriceRangesController,
    StorefrontPriceRangesController,
    SiteSeoController,
    StorefrontSeoController,
    HeroCampaignsController,
    HeroTemplatesController,
    HeroExperimentsController,
    StorefrontHeroController,
  ],
  providers: [
    CustomerAccounts,
    CustomerSessions,
    CustomerCodes,
    CustomerGuard,
    SocialVerifier,
    Shop,
    Catalogue,
    SiteContent,
    PriceRangesService,
    SiteSeoService,
    HeroCampaignsService,
    HeroTemplatesService,
    HeroExperimentsService,
  ],
})
export class StorefrontModule {}
