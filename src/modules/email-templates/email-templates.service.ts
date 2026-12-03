import { createHash } from 'node:crypto';
import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type EmailTemplate } from '@prisma/client';
import type { Env } from '../../config/env.schema.js';
import { PrismaService } from '../../database/prisma.service.js';
import { escapeHtml } from '../../infrastructure/mail/escape-html.js';
import type { RenderedMail } from '../../infrastructure/mail/mail.constants.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { COMPANY_SETTINGS } from '../settings/definitions/company.settings.js';
import { SettingsService } from '../settings/settings.service.js';
import type {
  EmailTemplateDto,
  EmailTemplateSummaryDto,
  RenderedEmailDto,
  UpdateEmailTemplateDto,
} from './dto/email-template.dto.js';
import { emailLayout, htmlToText } from './email-layout.js';
import {
  checkTemplate,
  COMMON_TAGS,
  type CommonTag,
  type EmailTagDefinition,
  type EmailTemplateDefinition,
  fill,
} from './email-template.js';
import { EmailTemplateRegistry } from './email-template.registry.js';

type Values = Record<string, string | number>;
/** A plain object of the summary's fields (spread into the full DTO). */
type Summary = {
  [K in keyof EmailTemplateSummaryDto]: EmailTemplateSummaryDto[K];
};

/**
 * Renders emails from their templates (the administrator's version when
 * saved, else the default in code), and backs the template editor.
 */
@Injectable()
export class EmailTemplatesService {
  private readonly appUrl: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: EmailTemplateRegistry,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    config: ConfigService<Env, true>,
  ) {
    this.appUrl = config.get('APP_URL', { infer: true });
  }

  /** The email, ready for `MailService.send()`. */
  async render<T extends string>(
    definition: EmailTemplateDefinition<T>,
    values: Record<T, string | number>,
  ): Promise<RenderedMail> {
    const custom = await this.prisma.emailTemplate.findUnique({
      where: { key: definition.key },
    });
    return this.compose(
      custom?.subject ?? definition.subject,
      custom?.body ?? definition.body,
      values,
    );
  }

  list(group?: string): Promise<EmailTemplateSummaryDto[]> {
    const definitions = this.registry
      .all()
      .filter((d) => !group || d.group === group);
    return this.prisma.emailTemplate
      .findMany({ where: { key: { in: definitions.map((d) => d.key) } } })
      .then((rows) => {
        const custom = new Map(rows.map((row) => [row.key, row]));
        return definitions.map((d) => summary(d, custom.get(d.key)));
      });
  }

  async get(key: string): Promise<EmailTemplateDto> {
    const definition = this.registry.get(key);
    const custom = await this.prisma.emailTemplate.findUnique({
      where: { key },
      include: { updatedBy: { select: { id: true, name: true } } },
    });
    return {
      ...summary(definition, custom),
      tags: [...tagList(definition.tags, false), ...tagList(COMMON_TAGS, true)],
      subject: custom?.subject ?? definition.subject,
      body: custom?.body ?? definition.body,
      defaultSubject: definition.subject,
      defaultBody: definition.body,
      updatedBy: custom?.updatedBy ?? null,
    };
  }

  /** Saves the administrator's version; 400 with every problem found. */
  async update(
    key: string,
    dto: UpdateEmailTemplateDto,
    actorId: string,
  ): Promise<EmailTemplateDto> {
    const definition = this.registry.get(key);
    this.check(definition, dto.subject, dto.body);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.emailTemplate.findUnique({ where: { key } });
      const saved = await tx.emailTemplate.upsert({
        where: { key },
        create: {
          key,
          subject: dto.subject,
          body: dto.body,
          updatedById: actorId,
        },
        update: { subject: dto.subject, body: dto.body, updatedById: actorId },
      });
      await this.audit.record(
        {
          entityType: AuditEntity.EmailTemplate,
          entityId: saved.id,
          entityLabel: key,
          action: before ? AuditAction.UPDATED : AuditAction.CREATED,
          before: before && snapshot(before),
          after: snapshot(saved),
        },
        tx,
      );
    });
    return this.get(key);
  }

  /** Back to the default version in code. */
  async reset(key: string): Promise<EmailTemplateDto> {
    this.registry.get(key);
    await this.prisma.$transaction(async (tx) => {
      const before = await tx.emailTemplate.findUnique({ where: { key } });
      if (!before) return;
      await tx.emailTemplate.delete({ where: { key } });
      await this.audit.record(
        {
          entityType: AuditEntity.EmailTemplate,
          entityId: before.id,
          entityLabel: key,
          action: AuditAction.DELETED,
          before: snapshot(before),
        },
        tx,
      );
    });
    return this.get(key);
  }

  /**
   * The email as it would be sent, with sample values: the saved version,
   * or the subject and body given (checked like a save, not stored).
   */
  async preview(
    key: string,
    draft: { subject?: string; body?: string },
  ): Promise<RenderedEmailDto> {
    const definition = this.registry.get(key);
    const current = await this.get(key);
    const subject = draft.subject ?? current.subject;
    const body = draft.body ?? current.body;
    this.check(definition, subject, body);
    const samples = Object.fromEntries(
      Object.entries<EmailTagDefinition>(definition.tags).map(([name, tag]) => [
        name,
        tag.sample,
      ]),
    );
    return this.compose(subject, body, samples);
  }

  private check(
    definition: EmailTemplateDefinition,
    subject: string,
    body: string,
  ): void {
    const problems = checkTemplate(definition, subject, body);
    if (problems.length > 0) {
      throw new BadRequestException({
        message: problems,
        code: 'INVALID_EMAIL_TEMPLATE',
      });
    }
  }

  private async compose(
    subjectTemplate: string,
    bodyTemplate: string,
    values: Values,
  ): Promise<RenderedMail> {
    const company = await this.settings.get(COMPANY_SETTINGS);
    const all: Record<string, string> = {
      ...({
        app_name: company.companyName,
        app_url: this.appUrl,
        company_email: company.companyEmail ?? '',
        company_phone: company.companyPhone ?? '',
      } satisfies Record<CommonTag, string>),
      ...Object.fromEntries(
        Object.entries(values).map(([name, value]) => [name, String(value)]),
      ),
    };
    // The subject is a header: one line, never HTML.
    const subject = fill(subjectTemplate, all, (v) => v)
      .replace(/[\r\n]+/g, ' ')
      .trim();
    const body = fill(bodyTemplate, all, escapeHtml);
    return {
      subject,
      html: emailLayout(subject, body, {
        companyName: company.companyName,
        primaryColor: company.primaryColor,
        companyEmail: company.companyEmail,
        companyPhone: company.companyPhone,
      }),
      text: [htmlToText(body), '', `${company.companyName}`].join('\n'),
    };
  }
}

function summary(
  definition: EmailTemplateDefinition,
  custom: EmailTemplate | null | undefined,
): Summary {
  return {
    key: definition.key,
    group: definition.group,
    name: definition.name,
    description: definition.description,
    customized: Boolean(custom),
    updatedAt: custom?.updatedAt ?? null,
  };
}

function tagList(tags: Record<string, EmailTagDefinition>, common: boolean) {
  return Object.entries(tags).map(([name, tag]) => ({
    name,
    description: tag.description,
    sample: tag.sample,
    required: tag.required ?? false,
    common,
  }));
}

/** For the audit log: the subject, and a short fingerprint of the body. */
function snapshot(template: EmailTemplate) {
  return {
    subject: template.subject,
    body: `version ${createHash('sha256').update(template.body).digest('hex').slice(0, 8)} (${template.body.length} characters)`,
  };
}
