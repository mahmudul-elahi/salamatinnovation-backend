import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';

export class ContactTimelineQueryDto {
  @ApiPropertyOptional({
    type: [String],
    description:
      'Only these sources, comma-separated (see `sources` in the answer)',
  })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  types?: string[];

  @ApiPropertyOptional({
    format: 'date-time',
    description:
      'Events from this time (the balance still counts earlier ones)',
  })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({
    format: 'date-time',
    description: 'Events up to this time',
  })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ default: 100, minimum: 1, maximum: 500 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  limit: number = 100;
}

class TimelineBranchDto {
  @ApiProperty() id!: string;
  @ApiProperty() code!: string;
  @ApiProperty() name!: string;
}

class TimelineItemDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'contact' }) source!: string;
  @ApiProperty({ example: 'contact.created' }) type!: string;
  @ApiProperty() at!: Date;
  @ApiProperty() title!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: 'PS-000123' })
  reference?: string | null;
  @ApiPropertyOptional({ type: TimelineBranchDto, nullable: true })
  branch?: TimelineBranchDto | null;
  @ApiProperty({ type: String, nullable: true, example: '1500.0000' })
  amount!: string | null;
  @ApiPropertyOptional({
    enum: ['billed', 'paid', 'returned', 'refunded'],
    nullable: true,
  })
  effect?: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Change to the balance; positive when the contact owes more',
  })
  dueChange!: string | null;
  @ApiProperty({
    example: '1500.0000',
    description: 'The balance after this event; negative is an advance',
  })
  dueAfter!: string;
  @ApiPropertyOptional({ type: String, nullable: true }) link?: string | null;
}

class TimelineSummaryDto {
  @ApiProperty() billed!: string;
  @ApiProperty() paid!: string;
  @ApiProperty() returned!: string;
  @ApiProperty() refunded!: string;
  @ApiProperty({ description: 'The balance at `to` (or now)' }) due!: string;
}

class TimelineSourceDto {
  @ApiProperty() type!: string;
  @ApiProperty() description!: string;
}

export class ContactTimelineDto {
  @ApiProperty({ type: [TimelineItemDto], description: 'Newest first' })
  items!: TimelineItemDto[];
  @ApiProperty({ type: TimelineSummaryDto }) summary!: TimelineSummaryDto;
  @ApiProperty({
    type: [TimelineSourceDto],
    description: 'The sources you may see',
  })
  sources!: TimelineSourceDto[];
}

class ImportFailureErrorDto {
  @ApiProperty({ type: String, nullable: true }) column!: string | null;
  @ApiProperty() message!: string;
}

class ImportFailureDto {
  @ApiProperty({ description: 'Spreadsheet row (the heading is row 1)' })
  row!: number;
  @ApiProperty({ type: [ImportFailureErrorDto] })
  errors!: ImportFailureErrorDto[];
}

export class ContactImportResultDto {
  @ApiProperty({ description: 'Data rows read' }) total!: number;
  @ApiProperty() imported!: number;
  @ApiProperty({ type: [ImportFailureDto], description: 'At most 100 shown' })
  failures!: ImportFailureDto[];
  @ApiProperty() failedCount!: number;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The failed rows as a spreadsheet to fix and upload again',
  })
  failureReportUrl!: string | null;
}
