import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { UsersModule } from '../users/users.module.js';
import { ProfileController } from './controllers/profile.controller.js';
import { RoleMembersController } from './controllers/role-members.controller.js';
import { UsersController } from './controllers/users.controller.js';
import { AccountRulesService } from './services/account-rules.service.js';
import { AccountsService } from './services/accounts.service.js';
import { ProfileService } from './services/profile.service.js';
import { EmailTemplatesModule } from '../email-templates/email-templates.module.js';
import { ACCOUNT_INVITE_EMAIL } from './mail/account-invite.mail.js';

/**
 * Managing sign-in accounts: the account list and accounts without an
 * employee profile (/users), your own profile (/me), giving several
 * accounts a role, and the rules every account change follows
 * (AccountRulesService, also used by the employees module).
 */
@Module({
  imports: [
    UsersModule,
    AuthModule,
    EmailTemplatesModule.forFeature([ACCOUNT_INVITE_EMAIL]),
  ],
  controllers: [UsersController, RoleMembersController, ProfileController],
  providers: [AccountRulesService, AccountsService, ProfileService],
  exports: [AccountRulesService, AccountsService],
})
export class AccountsModule {}
