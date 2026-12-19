import { Module } from '@nestjs/common';
import { CatalogLookups } from './catalog.lookups.js';
import { AttributesController } from './controllers/attributes.controller.js';
import { BrandsController } from './controllers/brands.controller.js';
import { CategoriesController } from './controllers/categories.controller.js';
import {
  PricingController,
  ProductsController,
} from './controllers/products.controller.js';
import { ProductsImportService } from './import/products-import.service.js';
import { PricingService } from './pricing/pricing.service.js';
import { AttributesService } from './services/attributes.service.js';
import { BrandsService } from './services/brands.service.js';
import { CategoriesService } from './services/categories.service.js';
import { ProductsService } from './services/products.service.js';
import { VariantUsageRegistry } from './variant-usage.registry.js';

/**
 * Categories, brands, attributes, products with their variants and prices,
 * and the selling-price rule. Inventory (step 14) tells it which variants
 * have history through VariantUsageRegistry; offers (step 26) feed
 * PricingService.useOfferSource().
 */
@Module({
  controllers: [
    CategoriesController,
    BrandsController,
    AttributesController,
    ProductsController,
    PricingController,
  ],
  providers: [
    CategoriesService,
    BrandsService,
    AttributesService,
    ProductsService,
    ProductsImportService,
    PricingService,
    VariantUsageRegistry,
    CatalogLookups,
  ],
  exports: [PricingService, VariantUsageRegistry, CategoriesService],
})
export class CatalogModule {}
