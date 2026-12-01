import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { BranchesController } from './branches.controller.js';
import { BranchesService } from './branches.service.js';

/**
 * Branches and per-request branch scoping. `BranchContextGuard` is registered
 * globally in AppModule (after JwtAuthGuard); feature modules use
 * `@RequireBranch()`, `@CurrentBranch()` and `BranchScope` from here.
 */
@Module({
  imports: [UsersModule],
  controllers: [BranchesController],
  providers: [BranchesService],
  exports: [BranchesService],
})
export class BranchesModule {}
