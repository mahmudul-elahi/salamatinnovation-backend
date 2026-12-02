import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { RoleMembersController } from './controllers/role-members.controller.js';
import { UsersController } from './controllers/users.controller.js';
import { AccountRulesService } from './services/account-rules.service.js';
import { AccountsService } from './services/accounts.service.js';

/**
 * Managing sign-in accounts: the account list and accounts without an
 * employee profile (/users), giving several accounts a role, and the rules
 * every account change follows (AccountRulesService, also used by the
 * employees module).
 */
@Module({
  imports: [UsersModule, AuthModule],
  controllers: [UsersController, RoleMembersController],
  providers: [AccountRulesService, AccountsService],
  exports: [AccountRulesService],
})
export class AccountsModule {}
