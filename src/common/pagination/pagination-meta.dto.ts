import { ApiProperty } from '@nestjs/swagger';
import type { PaginationMeta } from './paginated-result.interface.js';

/** Swagger shape of `PaginatedResult.meta`, shared by every list response. */
export class PaginationMetaDto implements PaginationMeta {
  @ApiProperty() total!: number;
  @ApiProperty() page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty() totalPages!: number;
  @ApiProperty() hasNextPage!: boolean;
  @ApiProperty() hasPrevPage!: boolean;
}
