import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiPayloadTooLargeResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../infrastructure/minio/minio.service.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  AddJobChangeDto,
  CreateEmergencyContactDto,
  EmergencyContactDto,
  EmployeeAddressesDto,
  EmployeeDocumentDto,
  EmployeePersonalDto,
  JobHistoryDto,
  UpdateEmergencyContactDto,
  UpdateEmployeeAddressesDto,
  UpdateEmployeePersonalDto,
  UploadEmployeeDocumentDto,
} from '../dto/employee-details.dto.js';
import {
  DOCUMENT_TYPES_TEXT,
  MAX_DOCUMENT_BYTES,
  MAX_DOCUMENT_FILES,
} from '../document-files.js';
import { EmployeeDetailsService } from '../services/employee-details.service.js';
import { EmployeesService } from '../services/employees.service.js';

const SCOPE_NOTE =
  'Reads need the employee to be in your branches; changes also need you to hold every permission they have.';

const NOT_FOUND = 'No employee with this ID in your branches.';

/**
 * The tabs of an employee's record beyond the main profile: personal
 * details, addresses, emergency contacts, documents and job history.
 */
@ApiTags('Employees')
@ApiBearerAuth()
@Controller('employees/:id')
@ApiParam({ name: 'id', description: 'Employee ID' })
@ApiNotFoundResponse({ description: NOT_FOUND })
export class EmployeeDetailsController {
  constructor(
    private readonly details: EmployeeDetailsService,
    private readonly employees: EmployeesService,
  ) {}

  // -------------------------------------------------------------- personal

  @Get('personal')
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'Personal details of an employee',
    description: `Date and place of birth, marital status, religion, blood group, NID, TIN, job level. NID and TIN are null without employees:read_sensitive. Every field is null until first saved. ${SCOPE_NOTE}`,
  })
  @ApiOkResponse({ type: EmployeePersonalDto })
  getPersonal(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.details.getPersonal(actor, scope, id);
  }

  @Patch('personal')
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Edit personal details',
    description: `Send only the fields to change; null or an empty string clears one. Setting NID or TIN needs employees:read_sensitive. ${SCOPE_NOTE}`,
  })
  @ApiOkResponse({ type: EmployeePersonalDto })
  @ApiForbiddenResponse({
    description: 'NID or TIN sent without employees:read_sensitive.',
  })
  updatePersonal(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeePersonalDto,
  ) {
    return this.details.updatePersonal(actor, scope, id, dto);
  }

  // ------------------------------------------------------------- addresses

  @Get('addresses')
  @RequirePermissions('employees:read')
  @ApiOperation({ summary: 'Present and permanent address' })
  @ApiOkResponse({ type: EmployeeAddressesDto })
  getAddresses(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.details.getAddresses(scope, id);
  }

  @Put('addresses')
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Set the present and/or permanent address',
    description: `An address sent replaces that address whole; null removes it; one left out stays as it is. ${SCOPE_NOTE}`,
  })
  @ApiOkResponse({ type: EmployeeAddressesDto })
  updateAddresses(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeAddressesDto,
  ) {
    return this.details.updateAddresses(actor, scope, id, dto);
  }

  // ---------------------------------------------------- emergency contacts

  @Get('emergency-contacts')
  @RequirePermissions('employees:read')
  @ApiOperation({ summary: 'Emergency contacts, oldest first' })
  @ApiOkResponse({ type: [EmergencyContactDto] })
  listContacts(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.details.listContacts(scope, id);
  }

  @Post('emergency-contacts')
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Add an emergency contact',
    description: `At most 10 per employee. ${SCOPE_NOTE}`,
  })
  @ApiCreatedResponse({ type: EmergencyContactDto })
  addContact(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CreateEmergencyContactDto,
  ) {
    return this.details.addContact(actor, scope, id, dto);
  }

  @Patch('emergency-contacts/:contactId')
  @RequirePermissions('employees:write')
  @ApiOperation({ summary: 'Edit an emergency contact' })
  @ApiParam({ name: 'contactId' })
  @ApiOkResponse({ type: EmergencyContactDto })
  updateContact(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
    @Body() dto: UpdateEmergencyContactDto,
  ) {
    return this.details.updateContact(actor, scope, id, contactId, dto);
  }

  @Delete('emergency-contacts/:contactId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('employees:write')
  @ApiOperation({ summary: 'Remove an emergency contact' })
  @ApiParam({ name: 'contactId' })
  @ApiNoContentResponse()
  async removeContact(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('contactId', ParseUUIDPipe) contactId: string,
  ): Promise<void> {
    await this.details.removeContact(actor, scope, id, contactId);
  }

  // ------------------------------------------------------------- documents

  @Get('documents')
  @RequirePermissions('employees:read', 'employee_documents:read')
  @ApiOperation({
    summary: 'Documents on the employee record',
    description:
      'Newest first. Each has a temporary download link (valid 1 hour) that saves the file under its original name.',
  })
  @ApiOkResponse({ type: [EmployeeDocumentDto] })
  listDocuments(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.details.listDocuments(scope, id);
  }

  @Post('documents')
  @RequirePermissions('employees:read', 'employee_documents:write')
  @UseInterceptors(
    FilesInterceptor('files', MAX_DOCUMENT_FILES, {
      limits: { fileSize: MAX_DOCUMENT_BYTES, files: MAX_DOCUMENT_FILES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['name', 'files'],
      properties: {
        name: {
          type: 'string',
          example: 'NID copy',
          description: 'What the document is; every file gets this name',
        },
        files: {
          type: 'array',
          items: { type: 'string', format: 'binary' },
          description: `1 to ${MAX_DOCUMENT_FILES} files, each ${DOCUMENT_TYPES_TEXT}, at most 20 MB. The type is checked from the file's content.`,
        },
      },
    },
  })
  @ApiOperation({
    summary: 'Upload documents',
    description: `Stores each file as a document with the given name. Nothing is saved if any file is refused. ${SCOPE_NOTE}`,
  })
  @ApiCreatedResponse({ type: [EmployeeDocumentDto] })
  @ApiBadRequestResponse({
    description: `No files, or a file that is not ${DOCUMENT_TYPES_TEXT}.`,
  })
  @ApiPayloadTooLargeResponse({ description: 'A file over 20 MB.' })
  uploadDocuments(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UploadEmployeeDocumentDto,
    @UploadedFiles() files: FileToUpload[] | undefined,
  ) {
    return this.details.uploadDocuments(
      actor,
      scope,
      id,
      dto.name,
      files ?? [],
    );
  }

  @Delete('documents/:documentId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('employees:read', 'employee_documents:write')
  @ApiOperation({
    summary: 'Delete a document',
    description: 'Deletes the stored file too.',
  })
  @ApiParam({ name: 'documentId' })
  @ApiNoContentResponse()
  async removeDocument(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('documentId', ParseUUIDPipe) documentId: string,
  ): Promise<void> {
    await this.details.removeDocument(actor, scope, id, documentId);
  }

  // ----------------------------------------------------------- job history

  @Get('job-history')
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'Job history',
    description:
      'Department, designation, status and salary over time, newest first; the current value of each has no end date. Salaries are null without salaries:read. Includes deleted employees.',
  })
  @ApiOkResponse({ type: JobHistoryDto })
  jobHistory(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.employees.jobHistoryOf(actor, scope, id);
  }

  @Post('job-history')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Change department, designation, status or salary from a date',
    description: `Ends the current value the day before startDate (default today) and makes the new one current, on the employee too. Back-dating is allowed down to the current value's start; on that very day the current value is corrected instead. Salary needs salaries:write. Not on your own record. Returns the updated history. ${SCOPE_NOTE}`,
  })
  @ApiOkResponse({ type: JobHistoryDto })
  @ApiBadRequestResponse({
    description:
      'Unknown department/designation/status, the same value as now, or a date in the future, before the joining date or before the current value started.',
  })
  @ApiForbiddenResponse({
    description: 'Your own record, or salary without salaries:write.',
  })
  changeJob(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AddJobChangeDto,
  ) {
    return this.employees.changeJob(actor, scope, id, dto);
  }
}
