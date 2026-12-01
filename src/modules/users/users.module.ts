import { Module } from '@nestjs/common';
import { UsersService } from './users.service.js';

/**
 * Login accounts: lookups and the per-request auth-user cache. Accounts are
 * created, edited and deleted through the employees module.
 */
@Module({
  providers: [UsersService],
  exports: [UsersService],
})
export class UsersModule {}
