import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module.js';
import { CatalogModule } from '../catalog/catalog.module.js';
import { PromotionImages } from './promotion-images.js';
import {
  ContactLoyaltyController,
  CouponsController,
  EliteTiersController,
  EmiBanksController,
  OffersController,
} from './promotions.controllers.js';
import { CouponsService } from './services/coupons.service.js';
import { EliteTiersService } from './services/elite-tiers.service.js';
import { EmiBanksService } from './services/emi-banks.service.js';
import { LoyaltyService } from './services/loyalty.service.js';
import { OffersService } from './services/offers.service.js';

/**
 * Coupons, offers, the elite programme and EMI plans (step 26). Sales and
 * orders use it; it does not know them.
 */
@Module({
  imports: [AccountingModule, CatalogModule],
  controllers: [
    CouponsController,
    OffersController,
    EliteTiersController,
    EmiBanksController,
    ContactLoyaltyController,
  ],
  providers: [
    PromotionImages,
    CouponsService,
    OffersService,
    EliteTiersService,
    LoyaltyService,
    EmiBanksService,
  ],
  exports: [
    CouponsService,
    OffersService,
    EliteTiersService,
    LoyaltyService,
    EmiBanksService,
  ],
})
export class PromotionsModule {}
