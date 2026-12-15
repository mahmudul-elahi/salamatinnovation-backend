import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Put,
  UploadedFile,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import { PrismaService } from '../../database/prisma.service.js';
import {
  PublicImageUpload,
  publicImagePipe,
} from '../../infrastructure/images/image-upload.decorator.js';
import { escapeHtml } from '../../infrastructure/mail/escape-html.js';
import { MailTransportService } from '../../infrastructure/mail/mail-transport.service.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import { COMPANY_SETTINGS } from './definitions/company.settings.js';
import {
  COURIERS_SETTINGS,
  SMS_SETTINGS,
} from './definitions/delivery.settings.js';
import { CHAT_SETTINGS } from './definitions/chat.settings.js';
import { EMAIL_SETTINGS } from './definitions/email.settings.js';
import { HR_SETTINGS } from './definitions/hr.settings.js';
import { INVENTORY_SETTINGS } from './definitions/inventory.settings.js';
import { NOTIFICATION_SETTINGS } from './definitions/notifications.settings.js';
import {
  DELIVERY_SETTINGS,
  ORDERS_SETTINGS,
} from './definitions/orders.settings.js';
import { SECURITY_SETTINGS } from './definitions/security.settings.js';
import {
  SecuritySettingsDto,
  UpdateSecuritySettingsDto,
} from './dto/security-settings.dto.js';
import {
  MailStatusDto,
  SendTestMailDto,
  TestMailSentDto,
} from './dto/test-mail.dto.js';
import { SettingsAdminService } from './settings-admin.service.js';
import { settingsApiSchema } from './settings-openapi.js';
import { SettingsService } from './settings.service.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';

const PATCH_NOTE =
  'Send only the keys that change; the others keep their values. Unknown keys and invalid values are refused (400) with the reasons.';

/** A JSON object body, checked by the settings group's Zod schema. */
const objectBody = (body: unknown): Record<string, unknown> => {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Send a JSON object.');
  }
  return body as Record<string, unknown>;
};

/** Company-wide settings, one route pair per group. */
@ApiTags('Settings')
@ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly admin: SettingsAdminService,
    private readonly mail: MailTransportService,
    private readonly prisma: PrismaService,
  ) {}

  // Company

  @Get('company')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Company details, formats, colours and logos',
    description:
      'Every key, with its default when never set. Images are links (null when none). The same values, without login, at GET /public/settings.',
  })
  @ApiOkResponse({ schema: settingsApiSchema(COMPANY_SETTINGS, 'view') })
  getCompany() {
    return this.admin.view(COMPANY_SETTINGS);
  }

  @Patch('company')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change company settings',
    description: `${PATCH_NOTE} Images are uploaded with PUT /settings/company/images/:key.`,
  })
  @ApiBody({ schema: settingsApiSchema(COMPANY_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(COMPANY_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateCompany(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(COMPANY_SETTINGS, objectBody(body), actor.id);
  }

  @Put('company/images/:key')
  @RequirePermissions('settings:write')
  @ApiParam({
    name: 'key',
    enum: Object.keys(COMPANY_SETTINGS.images!),
  })
  @PublicImageUpload('The image')
  @ApiOperation({
    summary: 'Upload a company logo, icon or banner',
    description:
      'Replaces the previous image. Shrunk to fit (logos 1024px, icon 512px, banner 2400px, share image 1200px), stored as WebP, and served publicly.',
  })
  @ApiOkResponse({ schema: settingsApiSchema(COMPANY_SETTINGS, 'view') })
  @ApiNotFoundResponse({ description: 'No such image key.' })
  uploadCompanyImage(
    @CurrentUser() actor: RequestUser,
    @Param('key') key: string,
    @UploadedFile(publicImagePipe) file: FileToUpload,
  ) {
    return this.admin.uploadImage(COMPANY_SETTINGS, key, file.buffer, actor.id);
  }

  @Delete('company/images/:key')
  @RequirePermissions('settings:write')
  @ApiParam({
    name: 'key',
    enum: Object.keys(COMPANY_SETTINGS.images!),
  })
  @ApiOperation({ summary: 'Remove a company logo, icon or banner' })
  @ApiOkResponse({ schema: settingsApiSchema(COMPANY_SETTINGS, 'view') })
  @ApiNotFoundResponse({ description: 'No such image key.' })
  removeCompanyImage(
    @CurrentUser() actor: RequestUser,
    @Param('key') key: string,
  ) {
    return this.admin.removeImage(COMPANY_SETTINGS, key, actor.id);
  }

  // Email

  @Get('email')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Outgoing mail server',
    description:
      'Mail goes through this SMTP server once smtpHost and fromEmail are set; until then through the server environment (SMTP_*). The password reads as "••••".',
  })
  @ApiOkResponse({ schema: settingsApiSchema(EMAIL_SETTINGS, 'view') })
  getEmail() {
    return this.admin.view(EMAIL_SETTINGS);
  }

  @Patch('email')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the outgoing mail server',
    description: `${PATCH_NOTE} Used within 30 seconds by every server; try it with POST /settings/email/test.`,
  })
  @ApiBody({ schema: settingsApiSchema(EMAIL_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(EMAIL_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateEmail(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(EMAIL_SETTINGS, objectBody(body), actor.id);
  }

  @Get('email/status')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Whether mail can be sent, and through which server',
  })
  @ApiOkResponse({ type: MailStatusDto })
  async getEmailStatus(): Promise<MailStatusDto> {
    const route = await this.mail.route();
    return { configured: route !== 'none', route };
  }

  @Post('email/test')
  @IdempotentRoute()
  @HttpCode(200)
  @RequirePermissions('settings:write')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({
    summary: 'Send a test email now',
    description:
      'Sent at once (not queued) with the saved settings, so a wrong host, port or password is reported here. At most 5 a minute.',
  })
  @ApiOkResponse({ type: TestMailSentDto })
  @ApiBadRequestResponse({
    description:
      'The mail server refused or could not be reached; the message says why.',
  })
  async sendTestMail(@Body() dto: SendTestMailDto): Promise<TestMailSentDto> {
    const subject = dto.subject || 'Test email';
    const message =
      dto.message ||
      'This is a test email. If you can read it, outgoing mail works.';
    try {
      const route = await this.mail.send(dto.to, {
        subject,
        text: message,
        html: `<p>${escapeHtml(message).replace(/\n/g, '<br>')}</p>`,
      });
      return { configured: true, route };
    } catch (err) {
      throw new BadRequestException(
        `The test email could not be sent: ${(err as Error).message}`,
      );
    }
  }

  // HR

  @Get('hr')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Payroll, leave and attendance rules',
    description: 'API keys read as "••••" once set.',
  })
  @ApiOkResponse({ schema: settingsApiSchema(HR_SETTINGS, 'view') })
  getHr() {
    return this.admin.view(HR_SETTINGS);
  }

  @Patch('hr')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change payroll, leave and attendance rules',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(HR_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(HR_SETTINGS, 'view') })
  @ApiBadRequestResponse({
    description:
      'Unknown key, invalid value, or an employee status that does not exist.',
  })
  async updateHr(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    const patch = objectBody(body);
    const ids = [patch.paidLeaveStatusIds, patch.unpaidLeaveStatusIds]
      .filter(Array.isArray)
      .flat()
      .filter((id): id is string => typeof id === 'string');
    if (ids.length) {
      const unique = [...new Set(ids)];
      const found = await this.prisma.employeeStatus
        .count({ where: { id: { in: unique } } })
        // Not UUIDs: the schema check below gives the better message.
        .catch(() => unique.length);
      if (found !== unique.length) {
        throw new BadRequestException('Employee status not found.');
      }
    }
    return this.admin.update(HR_SETTINGS, patch, actor.id);
  }

  // Inventory

  @Get('inventory')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Stock rules: negative stock, low stock' })
  @ApiOkResponse({ schema: settingsApiSchema(INVENTORY_SETTINGS, 'view') })
  getInventory() {
    return this.admin.view(INVENTORY_SETTINGS);
  }

  @Patch('inventory')
  @RequirePermissions('settings:write')
  @ApiOperation({ summary: 'Change the stock rules', description: PATCH_NOTE })
  @ApiBody({ schema: settingsApiSchema(INVENTORY_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(INVENTORY_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateInventory(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(INVENTORY_SETTINGS, objectBody(body), actor.id);
  }

  // Online orders: payment gateways and customer sign-in

  @Get('orders')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Online orders: payment gateways and customer sign-in',
  })
  @ApiOkResponse({ schema: settingsApiSchema(ORDERS_SETTINGS, 'view') })
  getOrders() {
    return this.admin.view(ORDERS_SETTINGS);
  }

  @Patch('orders')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the online order settings',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(ORDERS_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(ORDERS_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateOrders(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(ORDERS_SETTINGS, objectBody(body), actor.id);
  }

  // Delivery charges inside and outside Dhaka

  @Get('delivery')
  @RequirePermissions('delivery:read')
  @ApiOperation({ summary: 'Delivery charges inside and outside Dhaka' })
  @ApiOkResponse({ schema: settingsApiSchema(DELIVERY_SETTINGS, 'view') })
  getDelivery() {
    return this.admin.view(DELIVERY_SETTINGS);
  }

  @Patch('delivery')
  @RequirePermissions('delivery:write')
  @ApiOperation({
    summary: 'Change the delivery charges',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(DELIVERY_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(DELIVERY_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateDelivery(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(DELIVERY_SETTINGS, objectBody(body), actor.id);
  }

  // Courier accounts and webhook secrets

  @Get('couriers')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Courier accounts and webhook secrets' })
  @ApiOkResponse({ schema: settingsApiSchema(COURIERS_SETTINGS, 'view') })
  getCouriers() {
    return this.admin.view(COURIERS_SETTINGS);
  }

  @Patch('couriers')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the courier accounts',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(COURIERS_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(COURIERS_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateCouriers(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(COURIERS_SETTINGS, objectBody(body), actor.id);
  }

  // Chat inbox: the Meta apps

  @Get('chat')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Meta accounts of the chat inbox (WhatsApp, Messenger, Instagram)',
    description:
      'The webhook address for the Meta app is /api/webhooks/meta, with webhookVerifyToken as its verify token.',
  })
  @ApiOkResponse({ schema: settingsApiSchema(CHAT_SETTINGS, 'view') })
  getChat() {
    return this.admin.view(CHAT_SETTINGS);
  }

  @Patch('chat')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the Meta accounts of the chat inbox',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(CHAT_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(CHAT_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateChat(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(CHAT_SETTINGS, objectBody(body), actor.id);
  }

  // Text messages

  @Get('sms')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Text messages' })
  @ApiOkResponse({ schema: settingsApiSchema(SMS_SETTINGS, 'view') })
  getSms() {
    return this.admin.view(SMS_SETTINGS);
  }

  @Patch('sms')
  @RequirePermissions('settings:write')
  @ApiOperation({ summary: 'Change the SMS account', description: PATCH_NOTE })
  @ApiBody({ schema: settingsApiSchema(SMS_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(SMS_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateSms(@CurrentUser() actor: RequestUser, @Body() body: unknown) {
    return this.admin.update(SMS_SETTINGS, objectBody(body), actor.id);
  }

  // Notifications

  @Get('notifications')
  @RequirePermissions('settings:read')
  @ApiOperation({ summary: 'Text messages and administrator notices' })
  @ApiOkResponse({ schema: settingsApiSchema(NOTIFICATION_SETTINGS, 'view') })
  getNotifications() {
    return this.admin.view(NOTIFICATION_SETTINGS);
  }

  @Patch('notifications')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change text message and notice settings',
    description: PATCH_NOTE,
  })
  @ApiBody({ schema: settingsApiSchema(NOTIFICATION_SETTINGS, 'patch') })
  @ApiOkResponse({ schema: settingsApiSchema(NOTIFICATION_SETTINGS, 'view') })
  @ApiBadRequestResponse({ description: 'Unknown key or invalid value.' })
  updateNotifications(
    @CurrentUser() actor: RequestUser,
    @Body() body: unknown,
  ) {
    return this.admin.update(NOTIFICATION_SETTINGS, objectBody(body), actor.id);
  }

  // Security

  @Get('security')
  @RequirePermissions('settings:read')
  @ApiOperation({
    summary: 'Sign-in rules: required two-step sign-in, idle timeout',
  })
  @ApiOkResponse({ type: SecuritySettingsDto })
  getSecurity() {
    return this.settings.view(SECURITY_SETTINGS);
  }

  @Patch('security')
  @RequirePermissions('settings:write')
  @ApiOperation({
    summary: 'Change the sign-in rules',
    description:
      'Takes effect within 30 seconds on every server. Turning on required two-step sign-in does not sign anyone out: people without it can only set it up until they do. Only a session that passed two-step sign-in itself can turn it on. The idle timeout ends sessions with no request for that long.',
  })
  @ApiOkResponse({ type: SecuritySettingsDto })
  @ApiBadRequestResponse({
    description:
      'Turning on required two-step sign-in from a session without it.',
  })
  updateSecurity(
    @CurrentUser() actor: RequestUser,
    @Body() dto: UpdateSecuritySettingsDto,
  ) {
    // Otherwise the person turning it on would lock themselves out of every
    // screen, this one included, until they set it up.
    if (dto.mfaRequired === true && !actor.mfa) {
      throw new BadRequestException(
        'Set up two-step sign-in for yourself first (or sign in with a passkey), then require it for everyone.',
      );
    }
    return this.settings.update(
      SECURITY_SETTINGS,
      dto as Record<string, unknown>,
      actor.id,
    );
  }
}
