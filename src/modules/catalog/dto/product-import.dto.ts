import { ApiProperty } from '@nestjs/swagger';

class ProductImportErrorDto {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The column heading; null when it is about the whole row',
  })
  column!: string | null;
  @ApiProperty() message!: string;
}

class ProductImportFailureDto {
  @ApiProperty({ description: 'Spreadsheet row (the heading is row 1)' })
  row!: number;
  @ApiProperty({ type: [ProductImportErrorDto] })
  errors!: ProductImportErrorDto[];
}

class ImportedProductDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ description: 'Variants added with it' }) variants!: number;
}

export class ProductImportResultDto {
  @ApiProperty({ description: 'Data rows read (one per variant)' })
  total!: number;
  @ApiProperty({ description: 'Products added' }) imported!: number;
  @ApiProperty({ description: 'Variants added' }) variants!: number;
  @ApiProperty({
    type: [ImportedProductDto],
    description: 'The products added; at most 100 shown',
  })
  products!: ImportedProductDto[];
  @ApiProperty({ description: 'Rows not imported' }) failedCount!: number;
  @ApiProperty({
    type: [ProductImportFailureDto],
    description: 'At most 100 shown',
  })
  failures!: ProductImportFailureDto[];
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The rows not imported as a spreadsheet, wrong cells in red, to fix and upload again',
  })
  failureReportUrl!: string | null;
}
