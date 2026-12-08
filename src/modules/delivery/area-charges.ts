import {
  Body,
  Controller,
  Get,
  Injectable,
  NotFoundException,
  Param,
  ParseIntPipe,
  Patch,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { AuditAction, type Prisma } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, ValidateIf } from 'class-validator';
import { RequirePermissions } from '../../common/decorators/permissions.decorator.js';
import {
  createPaginatedResult,
  type PaginatedResult,
} from '../../common/pagination/paginated-result.interface.js';
import { PaginationDto } from '../../common/pagination/pagination.dto.js';
import { IsMoney, moneyText } from '../../common/validation/money.js';
import { PrismaService } from '../../database/prisma.service.js';
import { AuditEntity } from '../audit/audit.constants.js';
import { AuditService } from '../audit/audit.service.js';
import { listOf } from '../cms/content.controller.js';
import { BooleanQuery, OptionalText } from '../cms/dto/fields.js';

export class AreaChargeQueryDto extends PaginationDto {
  @ApiPropertyOptional({ type: Number })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  districtId?: number;

  @BooleanQuery('Only areas with, or without, a charge of their own')
  hasCharge?: boolean;
}

export class SetAreaChargeDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '90.00',
    description: 'Null: the inside or outside Dhaka charge. 0: free.',
  })
  @ValidateIf((_dto, value) => value !== null)
  @IsMoney()
  shippingCharge!: string | null;
}

export class SetAreaChargesDto extends SetAreaChargeDto {
  @ApiProperty() @IsInt() districtId!: number;

  @OptionalText(150, 'Only the areas of this thana')
  thana?: string | null;
}

export class AreaChargeDto {
  @ApiProperty() id!: number;
  @ApiProperty() name!: string;
  @ApiProperty({ type: String, nullable: true }) thana!: string | null;
  @ApiProperty({ type: String, nullable: true }) postcode!: string | null;
  @ApiProperty() districtId!: number;
  @ApiProperty() district!: string;
  @ApiProperty({ type: String, nullable: true }) shippingCharge!: string | null;
}

export class AreasChangedDto {
  @ApiProperty({ description: 'Areas whose charge is now this' })
  updated!: number;
}

const include = { district: { select: { name: true } } } as const;
type Row = Prisma.AreaGetPayload<{ include: typeof include }>;

/** Areas whose delivery costs something else than the rest. */
@Injectable()
export class AreaCharges {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async list(
    query: AreaChargeQueryDto,
  ): Promise<PaginatedResult<AreaChargeDto>> {
    const search = query.search?.trim();
    const like = { contains: search, mode: 'insensitive' } as const;
    const where: Prisma.AreaWhereInput = {
      districtId: query.districtId,
      shippingCharge:
        query.hasCharge === undefined
          ? undefined
          : query.hasCharge
            ? { not: null }
            : null,
      OR: search
        ? [
            { name: like },
            { thana: like },
            { postcode: like },
            { district: { name: like } },
          ]
        : undefined,
    };
    const [rows, total] = await Promise.all([
      this.prisma.area.findMany({
        where,
        include,
        orderBy: [
          { district: { name: 'asc' } },
          { name: 'asc' },
          { id: 'asc' },
        ],
        skip: query.skip,
        take: query.limit,
      }),
      this.prisma.area.count({ where }),
    ]);
    return createPaginatedResult(
      rows.map(toDto),
      total,
      query.page,
      query.limit,
    );
  }

  async set(id: number, shippingCharge: string | null): Promise<AreaChargeDto> {
    const current = await this.prisma.area.findUnique({
      where: { id },
      include,
    });
    if (!current) throw new NotFoundException('Area not found.');
    return this.prisma.$transaction(async (tx) => {
      const row = await tx.area.update({
        where: { id },
        data: { shippingCharge },
        include,
      });
      await this.audit.record(
        {
          entityType: AuditEntity.Area,
          entityId: String(id),
          entityLabel: `${row.name}, ${row.district.name}`,
          action: AuditAction.UPDATED,
          before: { shippingCharge: moneyText(current.shippingCharge) },
          after: { shippingCharge: moneyText(row.shippingCharge) },
        },
        tx,
      );
      return toDto(row);
    });
  }

  async setMany(dto: SetAreaChargesDto): Promise<AreasChangedDto> {
    const { districtId, thana, shippingCharge } = dto;
    const district = await this.prisma.district.findUnique({
      where: { id: districtId },
      select: { name: true },
    });
    return this.prisma.$transaction(async (tx) => {
      const { count } = await tx.area.updateMany({
        where: { districtId, thana: thana ?? undefined },
        data: { shippingCharge },
      });
      if (!district || count === 0) {
        throw new NotFoundException('No area there.');
      }
      await this.audit.record(
        {
          entityType: AuditEntity.Area,
          entityId: `district:${districtId}`,
          entityLabel: [thana, district.name].filter(Boolean).join(', '),
          action: AuditAction.UPDATED,
          after: {
            shippingCharge: shippingCharge ?? 'standard charge',
            areas: count,
          },
        },
        tx,
      );
      return { updated: count };
    });
  }
}

const toDto = (row: Row): AreaChargeDto => ({
  id: row.id,
  name: row.name,
  thana: row.thana,
  postcode: row.postcode,
  districtId: row.districtId,
  district: row.district.name,
  shippingCharge: moneyText(row.shippingCharge),
});

@ApiTags('Delivery charges')
@ApiBearerAuth()
@Controller('areas')
export class AreaChargesController {
  constructor(private readonly charges: AreaCharges) {}

  @Get('shipping-charges')
  @RequirePermissions('delivery:read')
  @ApiOperation({ summary: 'Areas and their delivery charges' })
  @ApiOkResponse({ type: listOf(AreaChargeDto) })
  list(@Query() query: AreaChargeQueryDto) {
    return this.charges.list(query);
  }

  @Patch('shipping-charges')
  @RequirePermissions('delivery:read', 'delivery:write')
  @ApiOperation({ summary: 'Set one charge for a whole district or thana' })
  @ApiOkResponse({ type: AreasChangedDto })
  @ApiNotFoundResponse()
  setMany(@Body() dto: SetAreaChargesDto) {
    return this.charges.setMany(dto);
  }

  @Patch(':id/shipping-charge')
  @RequirePermissions('delivery:read', 'delivery:write')
  @ApiOperation({ summary: "Set an area's delivery charge" })
  @ApiOkResponse({ type: AreaChargeDto })
  @ApiNotFoundResponse()
  set(@Param('id', ParseIntPipe) id: number, @Body() dto: SetAreaChargeDto) {
    return this.charges.set(id, dto.shippingCharge);
  }
}
