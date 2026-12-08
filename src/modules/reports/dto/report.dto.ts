import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';

export class ReportColumnDto {
  @ApiProperty({ example: 'total' }) key!: string;
  @ApiProperty({ example: 'Total' }) label!: string;
  @ApiProperty({ enum: ['text', 'date', 'number', 'money', 'status'] })
  type!: string;
  @ApiProperty({ description: 'Added up in `totals`' }) total!: boolean;
  @ApiProperty({ description: 'Printed even when `columns` leaves it out' })
  always!: boolean;
}

export class ReportInfoDto {
  @ApiProperty({ example: 'sales' }) key!: string;
  @ApiProperty({ example: 'Sales' }) title!: string;
  @ApiProperty({ enum: ['Trade', 'Inventory', 'Money'] }) group!: string;
  @ApiProperty({ type: [ReportColumnDto] }) columns!: ReportColumnDto[];
  @ApiProperty({ type: [String], example: ['from', 'to', 'branchId'] })
  filters!: string[];
  @ApiProperty({
    type: [String],
    description: 'Values of the `status` filter',
  })
  statuses!: string[];
}

export class ReportCatalogDto {
  @ApiProperty({ type: [ReportInfoDto] }) items!: ReportInfoDto[];
}

export class ReportPageDto {
  @ApiProperty({ type: ReportInfoDto }) report!: ReportInfoDto;
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-01' })
  from!: string | null;
  @ApiPropertyOptional({ type: String, nullable: true, example: '2026-12-31' })
  to!: string | null;
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description:
      'One object per row: `id` and a value per column (money as text, dates as YYYY-MM-DD)',
  })
  items!: Record<string, string | number | null>[];
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    description: 'Over every matching row, not only this page',
  })
  totals!: Record<string, string | number>;
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
}
