import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  MaxFileSizeValidator,
  ParseFilePipe,
  Put,
  Query,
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
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiPayloadTooLargeResponse,
  ApiTags,
  PickType,
} from '@nestjs/swagger';
import { CurrentUser } from '../../../common/decorators/current-user.decorator.js';
import { IdempotentRoute } from '../../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../../common/types/authenticated-user.js';
import type { FileToUpload } from '../../../common/types/file-to-upload.js';
import type { BranchScope } from '../../branches/branch-scope.js';
import { CurrentBranch } from '../../branches/decorators/current-branch.decorator.js';
import {
  CreateDirectorDto,
  DirectorBranchBalanceDto,
  DirectorBranchesDto,
  DirectorDto,
  DirectorListDto,
  DirectorListQueryDto,
  DirectorMovementListDto,
  DirectorMovementQueryDto,
  DirectorTotalsDto,
  UpdateDirectorDto,
} from '../dto/director.dto.js';
import { MAX_PARTY_IMAGE_BYTES } from '../../contacts/party-files.service.js';
import { DirectorsService } from '../services/directors.service.js';

export class DirectorFigureQueryDto extends PickType(DirectorListQueryDto, [
  'branchId',
] as const) {}

const NOT_FOUND = { description: 'No director with this ID.' };
const OTHER_BRANCH = { description: 'A branch you do not work in.' };

@ApiTags('Finance: directors')
@ApiBearerAuth()
@Controller('directors')
export class DirectorsController {
  constructor(private readonly directors: DirectorsService) {}

  @Get()
  @RequirePermissions('directors:read')
  @ApiOperation({
    summary: 'List directors with their totals',
    description:
      'Every director, by name. Totals cover the selected branch, else every branch you work in.',
  })
  @ApiOkResponse({ type: DirectorListDto })
  @ApiForbiddenResponse(OTHER_BRANCH)
  list(
    @CurrentBranch() scope: BranchScope,
    @Query() query: DirectorListQueryDto,
  ) {
    return this.directors.list(scope, query);
  }

  @Get(':id')
  @RequirePermissions('directors:read')
  @ApiOperation({ summary: 'One director with their totals' })
  @ApiOkResponse({ type: DirectorDto })
  @ApiNotFoundResponse(NOT_FOUND)
  get(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.directors.findById(scope, id);
  }

  @Post()
  @RequirePermissions('directors:write')
  @IdempotentRoute()
  @ApiOperation({
    summary: 'Add a director',
    description:
      'For the super admin only. An account of kind DIRECTOR; they are emailed a link to set their password. branchIds are both where they may work and where their deposits and withdrawals are recorded. The rules of POST /users apply.',
  })
  @ApiCreatedResponse({ type: DirectorDto })
  @ApiBadRequestResponse({ description: 'Unknown role or branch.' })
  @ApiForbiddenResponse({
    description: 'You are not the super admin.',
  })
  @ApiConflictResponse({ description: 'The email is already used.' })
  create(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Body() dto: CreateDirectorDto,
  ) {
    return this.directors.create(actor, scope, dto);
  }

  @Put(':id/photo')
  @RequirePermissions('directors:write')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_PARTY_IMAGE_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: {
          type: 'string',
          format: 'binary',
          description:
            'JPEG, PNG or WebP, at most 10 MB. Stored as a 512px square and a 128px copy.',
        },
      },
    },
  })
  @ApiOperation({
    summary: "Set a director's photo",
    description: 'Replaces the previous one.',
  })
  @ApiOkResponse({ type: DirectorDto })
  @ApiBadRequestResponse({ description: 'Not an image we accept.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiPayloadTooLargeResponse({ description: 'Larger than 10 MB.' })
  setPhoto(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @UploadedFile(
      new ParseFilePipe({
        fileIsRequired: true,
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_PARTY_IMAGE_BYTES }),
        ],
      }),
    )
    file: FileToUpload,
  ) {
    return this.directors.setPhoto(actor, scope, id, file);
  }

  @Delete(':id/photo')
  @RequirePermissions('directors:write')
  @ApiOperation({ summary: "Remove a director's photo" })
  @ApiOkResponse({ type: DirectorDto })
  @ApiNotFoundResponse(NOT_FOUND)
  removePhoto(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.directors.removePhoto(scope, id);
  }

  @Patch(':id')
  @RequirePermissions('directors:write')
  @ApiOperation({
    summary: 'Edit a director’s account',
    description:
      'The rules of PATCH /users/:id apply. branchIds here are where they may work; where their money is recorded is PUT /directors/:id/branches.',
  })
  @ApiOkResponse({ type: DirectorDto })
  @ApiNotFoundResponse(NOT_FOUND)
  update(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateDirectorDto,
  ) {
    return this.directors.update(actor, scope, id, dto);
  }

  @Put(':id/branches')
  @RequirePermissions('directors:write')
  @ApiOperation({
    summary: 'Choose where their deposits and withdrawals are recorded',
    description:
      'Laravel income and investment categories (a director and a shop). Gives no access to the branches.',
  })
  @ApiOkResponse({ type: DirectorDto })
  @ApiForbiddenResponse(OTHER_BRANCH)
  @ApiNotFoundResponse(NOT_FOUND)
  setBranches(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DirectorBranchesDto,
  ) {
    return this.directors.setBranches(scope, id, dto.branchIds);
  }

  @Delete(':id')
  @HttpCode(204)
  @RequirePermissions('directors:delete')
  @ApiOperation({
    summary: 'Delete a director',
    description: 'Can be restored with POST /users/:id/restore.',
  })
  @ApiNoContentResponse({ description: 'Deleted.' })
  @ApiNotFoundResponse(NOT_FOUND)
  @ApiConflictResponse({
    description:
      'Their balance is not 0, or they own an active payment method.',
  })
  remove(
    @CurrentUser() actor: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.directors.remove(actor, scope, id);
  }

  @Get(':id/statistics')
  @RequirePermissions('directors:read')
  @ApiOperation({ summary: 'Total deposit, total withdraw and balance' })
  @ApiOkResponse({ type: DirectorTotalsDto })
  @ApiNotFoundResponse(NOT_FOUND)
  statistics(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DirectorFigureQueryDto,
  ) {
    return this.directors.statistics(scope, id, query.branchId);
  }

  @Get(':id/branch-balances')
  @RequirePermissions('directors:read')
  @ApiOperation({
    summary: 'Deposits, withdrawals and balance per branch',
    description: 'Laravel shop-balances.',
  })
  @ApiOkResponse({ type: [DirectorBranchBalanceDto] })
  @ApiNotFoundResponse(NOT_FOUND)
  branchBalances(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return this.directors.branchBalances(scope, id);
  }

  @Get(':id/deposits')
  @RequirePermissions('directors:read')
  @ApiOperation({ summary: 'Their deposits, automatic ones included' })
  @ApiOkResponse({ type: DirectorMovementListDto })
  deposits(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DirectorMovementQueryDto,
  ) {
    query.directorId = id;
    return this.directors.movements(scope, 'DIRECTOR_DEPOSIT', query);
  }

  @Get(':id/withdrawals')
  @RequirePermissions('directors:read')
  @ApiOperation({ summary: 'Their withdrawals, automatic ones included' })
  @ApiOkResponse({ type: DirectorMovementListDto })
  withdrawals(
    @CurrentBranch() scope: BranchScope,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: DirectorMovementQueryDto,
  ) {
    query.directorId = id;
    return this.directors.movements(scope, 'DIRECTOR_WITHDRAWAL', query);
  }
}
