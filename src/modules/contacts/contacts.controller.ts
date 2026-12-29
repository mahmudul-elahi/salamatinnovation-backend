import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConflictResponse,
  ApiConsumes,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiProduces,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { BypassTransform } from '../../common/decorators/bypass-transform.decorator.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../common/types/file-to-upload.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { MIME_TYPES } from '../documents/document-kind.js';
import type { ContactRow } from './contact-row.js';
import { ContactDetailsService } from './contact-details.service.js';
import { ContactTimelineService } from './contact-timeline.service.js';
import { ContactsImportService } from './contacts-import.service.js';
import { ContactsService } from './contacts.service.js';
import {
  ContactAddressDto,
  ContactAddressInputDto,
  ContactDocumentDto,
  UpdateContactAddressDto,
  UploadContactDocumentDto,
} from './dto/contact-details.dto.js';
import {
  ContactImportResultDto,
  ContactTimelineDto,
  ContactTimelineQueryDto,
} from './dto/contact-timeline.dto.js';
import {
  BulkDeleteContactsDto,
  ContactBranchesDto,
  ContactDetailDto,
  ContactListDto,
  ContactQueryDto,
  CreateContactDto,
  PhoneLookupDto,
  UpdateContactDto,
} from './dto/contact.dto.js';
import {
  MAX_PARTY_DOCUMENT_BYTES,
  MAX_PARTY_IMAGE_BYTES,
  type PartyImageShape,
} from './party-files.service.js';

const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

/** Multipart upload of one `file`, kept in memory. */
const OneFile = (maxBytes: number) =>
  UseInterceptors(
    FileInterceptor('file', { limits: { fileSize: maxBytes, files: 1 } }),
  );

const filePipe = (maxBytes: number) =>
  new ParseFilePipe({
    fileIsRequired: true,
    validators: [new MaxFileSizeValidator({ maxSize: maxBytes })],
  });

const fileBody = (description: string, extra: Record<string, object> = {}) => ({
  schema: {
    type: 'object',
    required: ['file', ...Object.keys(extra).filter((k) => k === 'name')],
    properties: {
      ...extra,
      file: { type: 'string', format: 'binary', description },
    },
  },
});

const IMAGE_TEXT: Record<PartyImageShape, string> = {
  photo:
    'JPEG, PNG or WebP, at most 10 MB. Stored as a 512px square and a 128px thumbnail.',
  logo: 'JPEG, PNG or WebP, at most 10 MB. Stored fitting 512px, not cropped.',
};

const DOCUMENT_TEXT =
  'An image, PDF, Word or Excel file, at most 20 MB; the type is read from its content.';

@ApiTags('Contacts')
@ApiBearerAuth()
@Controller('contacts')
export class ContactsController {
  constructor(
    private readonly contacts: ContactsService,
    private readonly details: ContactDetailsService,
    private readonly timelines: ContactTimelineService,
    private readonly importer: ContactsImportService,
  ) {}

  @Get()
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: 'List contacts',
    description:
      'Customers, suppliers and used-device sellers. role=customer or supplier gives the customer and supplier screens; types= is the People screen filter. Search matches name, business name, email and phone (any form: 01712…, +8801712…).',
  })
  @ApiOkResponse({ type: ContactListDto })
  list(@Query() query: ContactQueryDto) {
    return this.contacts.list(query);
  }

  @Get('by-phone/:phone')
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: 'Find a contact by phone',
    description:
      'For the POS and order screens before adding someone. Accepts 01712…, +8801712…, 8801712… or 008801712…; the answer says whether the number is valid and who has it.',
  })
  @ApiParam({ name: 'phone', example: '01712345678' })
  @ApiOkResponse({ type: PhoneLookupDto })
  byPhone(@Param('phone') phone: string) {
    return this.contacts.byPhone(phone);
  }

  @Get('import/template')
  @BypassTransform()
  @RequirePermissions('contacts:write')
  @ApiOperation({
    summary: 'Contact import template',
    description:
      'An Excel file with the columns the import reads and an example row.',
  })
  @ApiProduces(MIME_TYPES.xlsx)
  @Header('Content-Type', MIME_TYPES.xlsx)
  @Header('Content-Disposition', 'attachment; filename="contacts-import.xlsx"')
  async importTemplate(): Promise<StreamableFile> {
    return new StreamableFile(await this.importer.template());
  }

  @Post('import')
  @RequirePermissions('contacts:write')
  @IdempotentRoute()
  @OneFile(MAX_IMPORT_BYTES)
  @ApiConsumes('multipart/form-data')
  @ApiBody(
    fileBody(
      'Excel (.xlsx) or CSV, at most 10 MB and 5,000 rows. Columns: Name, Phone (required), Business Name, Secondary Phone, Email, Customer, Supplier (yes/no), Address, Note.',
    ),
  )
  @ApiOperation({
    summary: 'Import contacts',
    description:
      'Adds a contact for each new phone number. Rows with a phone already on file, a repeated phone or bad values are skipped and listed; failureReportUrl downloads them as a spreadsheet to fix and upload again. A row with neither Customer nor Supplier filled is a customer; a supplier needs a business name and an address.',
  })
  @ApiCreatedResponse({ type: ContactImportResultDto })
  @ApiBadRequestResponse({
    description: 'Not an Excel or CSV file, or too many rows.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'Required columns missing (code MISSING_COLUMNS).',
  })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  import(
    @CurrentUser() actor: RequestUser,
    @UploadedFile(filePipe(MAX_IMPORT_BYTES)) file: FileToUpload,
  ) {
    return this.importer.import(actor.id, file);
  }

  @Post('bulk-delete')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('contacts:delete')
  @ApiOperation({
    summary: 'Delete several contacts',
    description:
      'Soft delete: they can be restored. Unknown and already deleted IDs are skipped.',
  })
  @ApiOkResponse({
    schema: { type: 'object', properties: { deleted: { type: 'number' } } },
  })
  async bulkDelete(@Body() dto: BulkDeleteContactsDto) {
    return { deleted: await this.contacts.remove(dto.ids) };
  }

  @Get(':id')
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: 'Get one contact',
    description:
      'Deleted contacts too (deletedAt is set). invoiceAddress is what invoices print.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiNotFoundResponse({ description: 'No contact with this ID.' })
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return this.detail(await this.contacts.get(id));
  }

  @Post()
  @RequirePermissions('contacts:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Add a contact',
    description:
      'origin is the screen it is added from and sets its type (online customer, offline customer or supplier), which never changes. The phone is stored as E.164 and must be new. A supplier needs a business name and an address.',
  })
  @ApiCreatedResponse({ type: ContactDetailDto })
  @ApiBadRequestResponse({ description: 'Invalid fields, place or role.' })
  @ApiConflictResponse({
    description:
      'The phone (code PHONE_EXISTS) or email (EMAIL_EXISTS) already belongs to a contact; `existing` names it.',
  })
  async create(
    @CurrentUser() actor: RequestUser,
    @Body() dto: CreateContactDto,
  ) {
    return this.detail(await this.contacts.create(actor, dto));
  }

  @Patch(':id')
  @RequirePermissions('contacts:write')
  @ApiOperation({
    summary: 'Edit a contact',
    description:
      'Send only the fields to change, including note and rating. isCustomer and isSupplier add or remove a role; the type stays.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiNotFoundResponse({
    description: 'No contact with this ID, or it is deleted.',
  })
  @ApiConflictResponse({
    description: 'The phone or email belongs to another contact.',
  })
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateContactDto,
  ) {
    return this.detail(await this.contacts.update(id, dto));
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('contacts:delete')
  @ApiOperation({
    summary: 'Delete a contact',
    description: 'Soft delete: it can be restored.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: 'No contact with this ID, or it is deleted.',
  })
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.contacts.live(id);
    await this.contacts.remove([id]);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('contacts:delete')
  @ApiOperation({ summary: 'Restore a deleted contact' })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiNotFoundResponse({ description: 'No deleted contact with this ID.' })
  async restore(@Param('id', ParseUUIDPipe) id: string) {
    return this.detail(await this.contacts.restore(id));
  }

  @Put(':id/branches')
  @RequirePermissions('contacts:write')
  @ApiOperation({
    summary: 'Set the branches a supplier serves',
    description: 'Replaces the list. Only for suppliers.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiBadRequestResponse({
    description: 'Not a supplier, or an unknown branch.',
  })
  async setBranches(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactBranchesDto,
  ) {
    return this.detail(await this.contacts.setBranches(id, dto.branchIds));
  }

  // ------------------------------------------------------------- timeline

  @Get(':id/timeline')
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: "A contact's timeline",
    description:
      'Everything the contact did across modules, newest first, with the balance after each event (dueAfter; negative is an advance) and totals. Branch records stay inside your branches; sources needing a permission you lack are left out.',
  })
  @ApiOkResponse({ type: ContactTimelineDto })
  @ApiNotFoundResponse({ description: 'No contact with this ID.' })
  timeline(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: ContactTimelineQueryDto,
  ) {
    return this.timelines.timeline(actor, scope, id, query);
  }

  // ---------------------------------------------------------------- images

  @Put(':id/photo')
  @RequirePermissions('contacts:write')
  @OneFile(MAX_PARTY_IMAGE_BYTES)
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody(IMAGE_TEXT.photo))
  @ApiOperation({
    summary: "Set a contact's photo",
    description: 'Replaces the previous one.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  async setPhoto(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(filePipe(MAX_PARTY_IMAGE_BYTES)) file: FileToUpload,
  ) {
    return this.detail(
      await this.details.setImage(actor.id, id, 'photo', file),
    );
  }

  @Delete(':id/photo')
  @RequirePermissions('contacts:write')
  @ApiOperation({ summary: "Remove a contact's photo" })
  @ApiOkResponse({ type: ContactDetailDto })
  async removePhoto(@Param('id', ParseUUIDPipe) id: string) {
    return this.detail(await this.details.removeImage(id, 'photo'));
  }

  @Put(':id/logo')
  @RequirePermissions('contacts:write')
  @OneFile(MAX_PARTY_IMAGE_BYTES)
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody(IMAGE_TEXT.logo))
  @ApiOperation({
    summary: "Set a contact's business logo",
    description: 'Replaces the previous one.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  async setLogo(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(filePipe(MAX_PARTY_IMAGE_BYTES)) file: FileToUpload,
  ) {
    return this.detail(await this.details.setImage(actor.id, id, 'logo', file));
  }

  @Delete(':id/logo')
  @RequirePermissions('contacts:write')
  @ApiOperation({ summary: "Remove a contact's business logo" })
  @ApiOkResponse({ type: ContactDetailDto })
  async removeLogo(@Param('id', ParseUUIDPipe) id: string) {
    return this.detail(await this.details.removeImage(id, 'logo'));
  }

  @Put(':id/price-document')
  @RequirePermissions('contacts:write')
  @OneFile(MAX_PARTY_DOCUMENT_BYTES)
  @ApiConsumes('multipart/form-data')
  @ApiBody(fileBody(DOCUMENT_TEXT))
  @ApiOperation({
    summary: "Set a contact's price document",
    description:
      'Adds the file as a PRICE_LIST document named after the file and deletes the price document it replaces. The contact shows it as priceDocument.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  @ApiBadRequestResponse({ description: 'A file type that is not accepted.' })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 20 MB.' })
  async setPriceDocument(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(filePipe(MAX_PARTY_DOCUMENT_BYTES)) file: FileToUpload,
  ) {
    return this.detail(await this.details.setPriceDocument(actor.id, id, file));
  }

  @Delete(':id/price-document')
  @RequirePermissions('contacts:write')
  @ApiOperation({
    summary: "Remove a contact's price document",
    description:
      'Deletes the newest PRICE_LIST document; an older one, if any, becomes the price document.',
  })
  @ApiOkResponse({ type: ContactDetailDto })
  async removePriceDocument(@Param('id', ParseUUIDPipe) id: string) {
    return this.detail(await this.details.removePriceDocument(id));
  }

  // ------------------------------------------------------------- documents

  @Get(':id/documents')
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: "A contact's documents",
    description:
      'Price lists, agreements and others, newest first, each with a download link valid 1 hour.',
  })
  @ApiOkResponse({ type: [ContactDocumentDto] })
  documents(@Param('id', ParseUUIDPipe) id: string) {
    return this.details.documents(id);
  }

  @Post(':id/documents')
  @RequirePermissions('contacts:write')
  @IdempotentRoute()
  @OneFile(MAX_PARTY_DOCUMENT_BYTES)
  @ApiConsumes('multipart/form-data')
  @ApiBody(
    fileBody(DOCUMENT_TEXT, {
      name: { type: 'string', example: 'Price list December 2026' },
      kind: { type: 'string', enum: ['PRICE_LIST', 'AGREEMENT', 'OTHER'] },
    }),
  )
  @ApiOperation({ summary: 'Upload a contact document' })
  @ApiCreatedResponse({ type: ContactDocumentDto })
  @ApiBadRequestResponse({ description: 'A file type that is not accepted.' })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 20 MB.' })
  addDocument(
    @CurrentUser() actor: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadContactDocumentDto,
    @UploadedFile(filePipe(MAX_PARTY_DOCUMENT_BYTES)) file: FileToUpload,
  ) {
    return this.details.addDocument(actor.id, id, dto, file);
  }

  @Delete(':id/documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('contacts:write')
  @ApiOperation({ summary: 'Delete a contact document' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such document on this contact.' })
  removeDocument(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ) {
    return this.details.removeDocument(id, documentId);
  }

  // ------------------------------------------------------------- addresses

  @Get(':id/addresses')
  @RequirePermissions('contacts:read')
  @ApiOperation({
    summary: "A contact's saved addresses",
    description: 'The default first, then newest.',
  })
  @ApiOkResponse({ type: [ContactAddressDto] })
  addresses(@Param('id', ParseUUIDPipe) id: string) {
    return this.details.addresses(id);
  }

  @Post(':id/addresses')
  @RequirePermissions('contacts:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Add a saved address',
    description: 'isDefault=true makes it the only default.',
  })
  @ApiCreatedResponse({ type: ContactAddressDto })
  addAddress(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactAddressInputDto,
  ) {
    return this.details.addAddress(id, dto);
  }

  @Patch(':id/addresses/:addressId')
  @RequirePermissions('contacts:write')
  @ApiOperation({ summary: 'Edit a saved address' })
  @ApiOkResponse({ type: ContactAddressDto })
  @ApiNotFoundResponse({ description: 'No such address on this contact.' })
  updateAddress(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('addressId', ParseUUIDPipe) addressId: string,
    @Body() dto: UpdateContactAddressDto,
  ) {
    return this.details.updateAddress(id, addressId, dto);
  }

  @Delete(':id/addresses/:addressId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('contacts:write')
  @ApiOperation({ summary: 'Delete a saved address' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({ description: 'No such address on this contact.' })
  removeAddress(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('addressId', ParseUUIDPipe) addressId: string,
  ) {
    return this.details.removeAddress(id, addressId);
  }

  private async detail(row: ContactRow): Promise<ContactDetailDto> {
    const [dto, invoiceAddress, isEmailVerified] = await Promise.all([
      this.contacts.toDto(row),
      this.details.invoiceAddress(row),
      this.details.isEmailVerified(row),
    ]);
    return { ...dto, invoiceAddress, isEmailVerified };
  }
}
