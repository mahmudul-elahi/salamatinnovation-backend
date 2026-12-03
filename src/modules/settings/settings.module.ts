import { Global, Module } from '@nestjs/common';
import { BranchSettingsController } from './branch-settings.controller.js';
import { PublicSettingsController } from './public-settings.controller.js';
import { SettingsAdminService } from './settings-admin.service.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

/**
 * Company and branch settings (typed groups in `definitions/`). Global,
 * because rules such as the idle timeout and the mail server are read deep
 * inside other modules.
 */
@Global()
@Module({
  controllers: [
    SettingsController,
    BranchSettingsController,
    PublicSettingsController,
  ],
  providers: [SettingsService, SettingsAdminService],
  exports: [SettingsService, SettingsAdminService],
})
export class SettingsModule {}
