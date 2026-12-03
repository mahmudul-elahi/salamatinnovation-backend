import {
  Body,
  Controller,
  Delete,
  Get,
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
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiAcceptedResponse,
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiExtraModels,
  ApiPayloadTooLargeResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import {
  BRANCH_HEADER,
  type BranchScope,
} from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CreateEmployeeDto,
  EmployeeDto,
  EmployeeListDto,
  EmployeeListQueryDto,
  UpdateEmployeeDto,
} from '../dto/employee.dto.js';
import type { FileToUpload } from '../../../infrastructure/minio/minio.service.js';
import { MAX_PHOTO_BYTES } from '../photo.constants.js';
import { EmployeesService } from '../services/employees.service.js';
import { EmployeeDetailsService } from '../services/employee-details.service.js';
import {
  EmergencyContactDto,
  EmployeeAddressesDto,
  EmployeeDocumentDto,
  EmployeePersonalDto,
  JobHistoryDto,
} from '../dto/employee-details.dto.js';
import {
  AuditHistoryQueryDto,
  AuditLogListDto,
} from '../../audit/dto/audit-log.dto.js';

/** Multipart upload of one `photo` file, kept in memory (max 10 MB). */
const PhotoUpload = () =>
  UseInterceptors(
    FileInterceptor('photo', {
      limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
    }),
  );

const photoPipe = (fileIsRequired = true) =>
  new ParseFilePipe({
    fileIsRequired,
    validators: [new MaxFileSizeValidator({ maxSize: MAX_PHOTO_BYTES })],
  });

const PHOTO_FIELD = {
  type: 'string',
  format: 'binary',
  description:
    'Optional profile photo: JPEG, PNG or WebP, at most 10 MB. Stored as a 512px photo and a 128px thumbnail.',
};

/** JSON body, or the same fields as multipart/form-data plus a photo file. */
const employeeBody = (
  dto: typeof CreateEmployeeDto | typeof UpdateEmployeeDto,
) => ({
  description:
    'JSON, or multipart/form-data with the same fields plus an optional "photo" file. In form-data: booleans as "true"/"false", branchIds repeated (or a JSON array), and an empty phone or workShiftId clears it.',
  schema: {
    allOf: [
      { $ref: getSchemaPath(dto) },
      { type: 'object', properties: { photo: PHOTO_FIELD } },
    ],
  },
});

const PHOTO_BODY = {
  schema: {
    type: 'object',
    required: ['photo'],
    properties: {
      photo: {
        type: 'string',
        format: 'binary',
        description:
          'JPEG, PNG or WebP, at most 10 MB. Stored as a 512px photo and a 128px thumbnail.',
      },
    },
  },
};

const SCOPE_NOTE =
  'You only see and manage employees in your branches, and only those whose permissions you also have.';

@ApiTags('Employees')
@ApiExtraModels(CreateEmployeeDto, UpdateEmployeeDto)
@ApiBearerAuth()
@Controller('employees')
export class EmployeesController {
  constructor(
    private readonly employees: EmployeesService,
    private readonly details: EmployeeDetailsService,
  ) {}

  @Get()
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'List employees',
    description: `${SCOPE_NOTE} Send ${BRANCH_HEADER} to list one branch only. Search matches name, email, phone and employee code. Salaries are null without salaries:read.`,
  })
  @ApiHeader({ name: BRANCH_HEADER, required: false })
  @ApiOkResponse({ type: EmployeeListDto })
  list(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Query() query: EmployeeListQueryDto,
  ) {
    return this.employees.list(actor, scope, query);
  }

  @Get('me')
  @ApiOperation({
    summary: 'Your own employee record',
    description:
      'Needs no permission; includes your own salary. 404 for the super admin, who is not an employee.',
  })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({ description: 'You have no employee profile.' })
  me(@CurrentUser() actor: RequestUser) {
    return this.employees.findOwn(actor);
  }

  @Put('me/photo')
  @PhotoUpload()
  @ApiConsumes('multipart/form-data')
  @ApiBody(PHOTO_BODY)
  @ApiOperation({
    summary: 'Set your own profile photo',
    description: 'Needs no permission. Replaces the previous photo.',
  })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiBadRequestResponse({
    description: 'Missing, or not a JPEG/PNG/WebP image.',
  })
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  setOwnPhoto(
    @CurrentUser() actor: RequestUser,
    @UploadedFile(photoPipe()) file: FileToUpload,
  ) {
    return this.employees.setOwnPhoto(actor, file);
  }

  @Delete('me/photo')
  @ApiOperation({ summary: 'Remove your own profile photo' })
  @ApiOkResponse({ type: EmployeeDto })
  removeOwnPhoto(@CurrentUser() actor: RequestUser) {
    return this.employees.setOwnPhoto(actor, null);
  }

  // Your own record, read-only, needing no permission. Registered before the
  // `:id` routes so "me" is never taken for an employee ID.

  @Get('me/personal')
  @ApiOperation({
    summary: 'Your own personal details',
    description: 'Needs no permission; includes your own NID and TIN.',
  })
  @ApiOkResponse({ type: EmployeePersonalDto })
  @ApiNotFoundResponse({ description: 'You have no employee profile.' })
  ownPersonal(@CurrentUser() actor: RequestUser) {
    return this.details.getOwnPersonal(actor);
  }

  @Get('me/addresses')
  @ApiOperation({ summary: 'Your own addresses' })
  @ApiOkResponse({ type: EmployeeAddressesDto })
  ownAddresses(@CurrentUser() actor: RequestUser) {
    return this.details.getOwnAddresses(actor);
  }

  @Get('me/emergency-contacts')
  @ApiOperation({ summary: 'Your own emergency contacts' })
  @ApiOkResponse({ type: [EmergencyContactDto] })
  ownContacts(@CurrentUser() actor: RequestUser) {
    return this.details.listOwnContacts(actor);
  }

  @Get('me/documents')
  @ApiOperation({
    summary: 'Your own documents',
    description: 'Each with a temporary download link (valid 1 hour).',
  })
  @ApiOkResponse({ type: [EmployeeDocumentDto] })
  ownDocuments(@CurrentUser() actor: RequestUser) {
    return this.details.listOwnDocuments(actor);
  }

  @Get('me/job-history')
  @ApiOperation({
    summary: 'Your own job history',
    description: 'Department, designation, status and salary over time.',
  })
  @ApiOkResponse({ type: JobHistoryDto })
  ownJobHistory(@CurrentUser() actor: RequestUser) {
    return this.employees.ownJobHistory(actor);
  }

  @Get(':id')
  @RequirePermissions('employees:read')
  @ApiOperation({ summary: 'Get one employee' })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  get(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.employees.findById(actor, scope, id);
  }

  @Get(':id/history')
  @RequirePermissions('employees:read')
  @ApiOperation({
    summary: 'Change history of an employee',
    description:
      'Who created, changed, deleted or restored them and when, with old and new values, newest first. Includes deleted employees. Salary changes need salaries:read.',
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: AuditLogListDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  history(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: AuditHistoryQueryDto,
  ) {
    return this.employees.history(actor, scope, id, query.page, query.limit);
  }

  @Post()
  @RequirePermissions('employees:write')
  @PhotoUpload()
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody(employeeBody(CreateEmployeeDto))
  @ApiOperation({
    summary: 'Add an employee',
    description: `Creates their sign-in account (with an optional photo) and emails them a link to set their password (valid 7 days). ${SCOPE_NOTE}`,
  })
  @ApiPayloadTooLargeResponse({ description: 'Photo larger than 10 MB.' })
  @ApiCreatedResponse({ type: EmployeeDto })
  @ApiBadRequestResponse({
    description: 'Unknown role, branch, department or designation.',
  })
  @ApiForbiddenResponse({
    description: 'A role or branch beyond your own access.',
  })
  @ApiConflictResponse({ description: 'The email is already used.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateEmployeeDto,
    @UploadedFile(photoPipe(false)) photo?: FileToUpload,
  ) {
    return this.employees.create(actor, scope, dto, photo);
  }

  @Patch(':id')
  @RequirePermissions('employees:write')
  @PhotoUpload()
  @ApiConsumes('application/json', 'multipart/form-data')
  @ApiBody(employeeBody(UpdateEmployeeDto))
  @ApiOperation({
    summary: 'Edit an employee',
    description: `Send only the fields to change. A "photo" file replaces the photo; removePhoto=true removes it. Role and branch changes apply on their next request. Salary needs salaries:write. On your own record only name, email, phone, gender and the photo can change. ${SCOPE_NOTE}`,
  })
  @ApiPayloadTooLargeResponse({ description: 'Photo larger than 10 MB.' })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateEmployeeDto,
    @UploadedFile(photoPipe(false)) photo?: FileToUpload,
  ) {
    return this.employees.update(actor, scope, id, dto, photo);
  }

  @Post(':id/invite')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions('employees:write')
  @ApiOperation({
    summary: 'Email a new set-password link',
    description: `For when the first link expired or the account was created inactive. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiAcceptedResponse({ description: 'The email is queued.' })
  @ApiBadRequestResponse({ description: 'The account is inactive.' })
  async resendInvite(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.employees.resendInvite(actor, scope, id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions('employees:delete')
  @ApiOperation({
    summary: 'Delete an employee',
    description: `Signs them out everywhere and blocks sign-in at once. Their records are kept for history, and they can be restored. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description: 'No employee with this ID in your branches.',
  })
  async remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    await this.employees.remove(actor, scope, id);
  }

  @Post(':id/restore')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions('employees:delete')
  @ApiOperation({
    summary: 'Restore a deleted employee',
    description: `Their account becomes active again with its old password; send a new link if needed. Find deleted employees with GET /employees?deleted=true. ${SCOPE_NOTE}`,
  })
  @ApiParam({ name: 'id', description: 'Employee ID' })
  @ApiOkResponse({ type: EmployeeDto })
  @ApiNotFoundResponse({
    description: 'No deleted employee with this ID in your branches.',
  })
  restore(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.employees.restore(actor, scope, id);
  }
}
