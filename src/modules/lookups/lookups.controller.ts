import {
  BadRequestException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Query,
} from '@nestjs/common';
import {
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
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { hasPermission } from '../../common/authorization/can-grant.js';
import type { RequestUser } from '../../common/types/authenticated-user.js';
import type { BranchScope } from '../branches/branch-scope.js';
import { CurrentBranch } from '../branches/decorators/current-branch.decorator.js';
import {
  LOOKUP_DEFAULT_LIMIT,
  LookupKindListDto,
  LookupListDto,
  LookupQueryDto,
} from './dto/lookup.dto.js';
import { LookupRegistry } from './lookup.registry.js';

/** The query parameters every kind reads; the rest are its filters. */
const COMMON = new Set(['search', 'limit', 'ids']);

@ApiTags('Lookups')
@ApiBearerAuth()
@Controller('lookups')
export class LookupsController {
  constructor(private readonly registry: LookupRegistry) {}

  @Get()
  @ApiOperation({
    summary: 'The lookup kinds, with what each needs and takes',
  })
  @ApiOkResponse({ type: LookupKindListDto })
  list(): LookupKindListDto {
    return {
      items: this.registry.all().map((kind) => ({
        kind: kind.kind,
        description: kind.description,
        permission: kind.permission ?? null,
        filters: kind.filters ?? {},
        itemSchema: kind.item?.name ?? null,
      })),
    };
  }

  @Get(':kind')
  @ApiParam({
    name: 'kind',
    example: 'payment-methods',
    description:
      'GET /lookups lists every kind with its extra filters (e.g. areas: districtId) and the permission it needs',
  })
  @ApiOperation({
    summary: 'Choices for a select box',
    description:
      'Small lists (at most 50) of id and label plus a few fields per kind. GET /lookups lists the kinds, and for each its filters: query parameters it takes besides search, limit and ids (any other parameter is a 400). Each kind filters by your branches where that matters.',
  })
  @ApiQuery({
    name: 'search',
    required: false,
    description: 'Matches names (and codes, where there are any)',
  })
  @ApiQuery({
    name: 'limit',
    required: false,
    schema: { type: 'integer', default: 20, minimum: 1, maximum: 50 },
  })
  @ApiQuery({
    name: 'ids',
    required: false,
    description:
      'Comma-separated IDs: return these items (e.g. the values already chosen); search is ignored',
  })
  @ApiOkResponse({ type: LookupListDto })
  @ApiForbiddenResponse({
    description: 'The kind needs a permission you lack.',
  })
  @ApiNotFoundResponse({ description: 'No such kind.' })
  async find(
    @CurrentUser() user: RequestUser,
    @CurrentBranch() scope: BranchScope,
    @Param('kind') name: string,
    // Read raw: each kind takes its own filters, which a DTO would refuse.
    @Query() raw: Record<string, unknown>,
  ): Promise<LookupListDto> {
    const kind = this.registry.get(name);
    if (!kind) throw new NotFoundException(`No lookup "${name}".`);
    if (kind.permission && !hasPermission(user, kind.permission)) {
      throw new ForbiddenException(
        `This list needs the ${kind.permission} permission.`,
      );
    }
    const filters: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(raw)) {
      if (COMMON.has(key)) continue;
      if (!kind.filters?.[key]) {
        throw new BadRequestException(
          `Unknown parameter "${key}" for ${name}; it takes: ${['search', 'limit', 'ids', ...Object.keys(kind.filters ?? {})].join(', ')}.`,
        );
      }
      if (typeof value !== 'string') {
        throw new BadRequestException(`${key} must be given once.`);
      }
      filters[key] = value;
    }
    const query = plainToInstance(LookupQueryDto, {
      search: raw.search,
      limit: raw.limit,
      ids: raw.ids,
    });
    const errors = await validate(query);
    if (errors.length) {
      throw new BadRequestException(
        errors.flatMap((error) => Object.values(error.constraints ?? {})),
      );
    }
    const items = await kind.find({
      search: query.search?.trim() || undefined,
      limit: query.ids?.length ?? query.limit ?? LOOKUP_DEFAULT_LIMIT,
      ids: query.ids?.length ? query.ids : undefined,
      filters,
      user,
      scope,
    });
    return { items };
  }
}
