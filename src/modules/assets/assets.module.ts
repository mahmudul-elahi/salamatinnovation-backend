import { Module } from '@nestjs/common';
import {
  AssetCategoriesController,
  AssetsController,
} from './assets.controllers.js';
import { AssetsService } from './assets.service.js';

/** Company property lent to staff (step 23). */
@Module({
  controllers: [AssetCategoriesController, AssetsController],
  providers: [AssetsService],
})
export class AssetsModule {}
