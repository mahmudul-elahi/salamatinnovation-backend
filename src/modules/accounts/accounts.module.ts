import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { AccountRulesService } from './services/account-rules.service.js';

/**
 * Managing sign-in accounts: the rules every account change follows
 * (AccountRulesService, also used by the employees module).
 */
@Module({
  imports: [UsersModule, AuthModule],
  providers: [AccountRulesService],
  exports: [AccountRulesService],
})
export class AccountsModule {}
