import { Module } from '@nestjs/common';
import { CatalogModule } from '../catalog/catalog.module.js';
import { BarcodeLabelsDocument } from './barcodes/barcode-labels.document.js';
import { BarcodesService } from './barcodes/barcodes.service.js';
import { BarcodesController } from './controllers/barcodes.controller.js';
import {
  CarePlansController,
  ProductCarePlansController,
} from './controllers/care-plans.controller.js';
import { LabelDesignsController } from './controllers/label-designs.controller.js';
import { WarrantyTextsController } from './controllers/warranty-texts.controller.js';
import { LabelDesignsService } from './barcodes/label-designs.service.js';
import { WarrantyTextsService } from './services/warranty-texts.service.js';
import { GiftRulesController } from './controllers/gift-rules.controller.js';
import { ProductMediaController } from './controllers/product-media.controller.js';
import { SeoController } from './controllers/seo.controller.js';
import {
  ProductSpecsController,
  SpecGroupsController,
} from './controllers/specifications.controller.js';
import { ProductContentLookups } from './product-content.lookups.js';
import { ProductContentSupport } from './product-content.shared.js';
import {
  PageFetcher,
  SpecScraperService,
} from './scraping/spec-scraper.service.js';
import { CarePlansService } from './services/care-plans.service.js';
import { GiftRulesService } from './services/gift-rules.service.js';
import { ProductMediaService } from './services/product-media.service.js';
import { ProductSpecsService } from './services/product-specs.service.js';
import { SeoService } from './services/seo.service.js';
import { SpecGroupsService } from './services/spec-groups.service.js';

/**
 * Everything attached to a product beyond its prices (step 13):
 * specifications (and scraping them), SEO and long descriptions, gallery
 * images and videos, care plans, gifts, and barcode labels.
 */
@Module({
  imports: [CatalogModule],
  controllers: [
    SpecGroupsController,
    ProductSpecsController,
    SeoController,
    ProductMediaController,
    CarePlansController,
    ProductCarePlansController,
    GiftRulesController,
    BarcodesController,
    LabelDesignsController,
    WarrantyTextsController,
  ],
  providers: [
    ProductContentSupport,
    SpecGroupsService,
    ProductSpecsService,
    PageFetcher,
    SpecScraperService,
    SeoService,
    ProductMediaService,
    CarePlansService,
    GiftRulesService,
    BarcodesService,
    LabelDesignsService,
    WarrantyTextsService,
    BarcodeLabelsDocument,
    ProductContentLookups,
  ],
  exports: [SeoService, CarePlansService, GiftRulesService, BarcodesService],
})
export class ProductContentModule {}
