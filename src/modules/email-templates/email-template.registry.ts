import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { EmailTemplateDefinition } from './email-template.js';

/**
 * Every email template, registered by the modules that send them
 * (`EmailTemplatesModule.forFeature([...])`), for the editor.
 */
@Injectable()
export class EmailTemplateRegistry {
  private readonly templates = new Map<string, EmailTemplateDefinition>();

  register(...definitions: EmailTemplateDefinition[]): void {
    for (const definition of definitions) {
      const existing = this.templates.get(definition.key);
      if (existing && existing !== definition) {
        throw new ConflictException(
          `Email template "${definition.key}" is registered twice.`,
        );
      }
      this.templates.set(definition.key, definition);
    }
  }

  get(key: string): EmailTemplateDefinition {
    const definition = this.templates.get(key);
    if (!definition) throw new NotFoundException('Email template not found.');
    return definition;
  }

  all(): EmailTemplateDefinition[] {
    return [...this.templates.values()].sort(
      (a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name),
    );
  }
}
