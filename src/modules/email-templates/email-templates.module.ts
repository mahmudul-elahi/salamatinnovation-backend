import { type DynamicModule, Global, Module } from '@nestjs/common';
import type { EmailTemplateDefinition } from './email-template.js';
import { EmailTemplateRegistry } from './email-template.registry.js';
import { EmailTemplatesController } from './email-templates.controller.js';
import { EmailTemplatesService } from './email-templates.service.js';

const FEATURE_TEMPLATES = 'EMAIL_TEMPLATES_FEATURE_TEMPLATES';
const FEATURE_REGISTERED = 'EMAIL_TEMPLATES_FEATURE_REGISTERED';

/**
 * Email templates: `EmailTemplatesService.render()` for every module, and
 * the editor routes. A module that sends email lists its templates with
 * `EmailTemplatesModule.forFeature([...])` so the editor shows them.
 */
@Global()
@Module({
  controllers: [EmailTemplatesController],
  providers: [EmailTemplateRegistry, EmailTemplatesService],
  exports: [EmailTemplateRegistry, EmailTemplatesService],
})
export class EmailTemplatesModule {
  static forFeature(templates: EmailTemplateDefinition[]): DynamicModule {
    return {
      module: EmailTemplatesFeatureModule,
      providers: [
        // Also what tells one feature's module from another's.
        { provide: FEATURE_TEMPLATES, useValue: templates },
        {
          provide: FEATURE_REGISTERED,
          inject: [EmailTemplateRegistry, FEATURE_TEMPLATES],
          useFactory: (
            registry: EmailTemplateRegistry,
            list: EmailTemplateDefinition[],
          ) => {
            registry.register(...list);
            return true;
          },
        },
      ],
    };
  }
}

@Module({})
class EmailTemplatesFeatureModule {}
