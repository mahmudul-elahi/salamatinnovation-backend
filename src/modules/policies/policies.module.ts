import { Module } from '@nestjs/common';
import {
  PoliciesController,
  PublicPoliciesController,
} from './policies.controller.js';
import { PoliciesService } from './policies.service.js';

/** Policy texts per online store (returns, warranty, privacy, terms…). */
@Module({
  controllers: [PoliciesController, PublicPoliciesController],
  providers: [PoliciesService],
})
export class PoliciesModule {}
