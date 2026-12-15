import { Controller, Get, Param, Query } from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import { ReportCatalogDto, ReportPageDto } from './dto/report.dto.js';
import { REPORTS, ReportsService } from './reports.service.js';

const REPORT_KEYS = REPORTS.map((r) => r.key);
const STATEMENT_KEYS = REPORTS.filter((r) => r.statement).map((r) => r.key);

const QUERY = {
  name: 'filters',
  required: false,
  style: 'form',
  explode: true,
  schema: { type: 'object', additionalProperties: { type: 'string' } },
  description:
    'page, limit, sortBy (a column), sortOrder, and the filters the catalog lists for the report. Ids and statuses take several values separated by commas.',
} as const;
const BAD_REQUEST = { description: 'Unknown or invalid filter.' };
const FORBIDDEN = {
  description: "You may not see this report's records, or that branch.",
};

/** Every report also needs read access to the records it lists. */
@ApiTags('Reports')
@ApiBearerAuth()
@Controller('reports')
export class ReportsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermissions('reports:read')
  @ApiOperation({
    summary: 'Reports you can open, with their columns and filters',
  })
  @ApiOkResponse({ type: ReportCatalogDto })
  catalog(@CurrentUser() user: RequestUser): ReportCatalogDto {
    return { items: this.reports.catalog(user, 'report') };
  }

  @Get(':key')
  @RequirePermissions('reports:read')
  @ApiParam({ name: 'key', enum: REPORT_KEYS, enumName: 'ReportKey' })
  @ApiQuery(QUERY)
  @ApiOperation({
    summary: 'A page of a report, with totals over every matching row',
    description:
      'Covers the branches in `branchId`, else the one in X-Branch-Id, else every branch you work in. For a file, POST /documents with kind `reports`.',
  })
  @ApiOkResponse({ type: ReportPageDto })
  @ApiBadRequestResponse(BAD_REQUEST)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ description: 'No such report.' })
  page(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('key') key: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ReportPageDto> {
    return this.reports.page(user, scope, key, 'report', query);
  }
}

@ApiTags('Reports')
@ApiBearerAuth()
@Controller('statements')
export class StatementsController {
  constructor(private readonly reports: ReportsService) {}

  @Get()
  @RequirePermissions('statements:read')
  @ApiOperation({ summary: "Statements you can open: today's records only" })
  @ApiOkResponse({ type: ReportCatalogDto })
  catalog(@CurrentUser() user: RequestUser): ReportCatalogDto {
    return { items: this.reports.catalog(user, 'statement') };
  }

  @Get(':key')
  @RequirePermissions('statements:read')
  @ApiParam({
    name: 'key',
    enum: STATEMENT_KEYS,
    enumName: 'StatementKey',
  })
  @ApiQuery(QUERY)
  @ApiOperation({
    summary: "Today's rows of a report (stock: what is in hand now)",
    description:
      'Takes the report’s filters except from and to. For a file, POST /documents with kind `statements`.',
  })
  @ApiOkResponse({ type: ReportPageDto })
  @ApiBadRequestResponse(BAD_REQUEST)
  @ApiForbiddenResponse(FORBIDDEN)
  @ApiNotFoundResponse({ description: 'No such statement.' })
  page(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('key') key: string,
    @Query() query: Record<string, unknown>,
  ): Promise<ReportPageDto> {
    return this.reports.page(user, scope, key, 'statement', query);
  }
}
