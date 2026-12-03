import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsOptional } from 'class-validator';
import { PaginationMetaDto } from '../../../common/pagination/pagination-meta.dto.js';
import { PaginationDto } from '../../../common/pagination/pagination.dto.js';

export const NOTIFICATION_STATUSES = ['read', 'unread'] as const;

/** `search` (from PaginationDto) matches the title or the text. */
export class NotificationQueryDto extends PaginationDto {
  @ApiPropertyOptional({ enum: NOTIFICATION_STATUSES })
  @IsOptional()
  @IsIn(NOTIFICATION_STATUSES)
  status?: (typeof NOTIFICATION_STATUSES)[number];

  @ApiPropertyOptional({ type: Date, example: '2026-12-01' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({
    type: Date,
    example: '2026-12-31',
    description: 'Up to the end of this day',
  })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class NotificationDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'documents.ready' }) type!: string;
  @ApiProperty({ example: 'Your document is ready' }) title!: string;
  @ApiProperty({ type: String, nullable: true }) body!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Frontend path to open',
  })
  link!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: true,
    nullable: true,
    description: 'Ids and values for the frontend',
  })
  data!: Record<string, unknown> | null;
  @ApiProperty({ type: Date, nullable: true }) readAt!: Date | null;
  @ApiProperty() createdAt!: Date;
}

export class NotificationListDto {
  @ApiProperty({ type: [NotificationDto] }) items!: NotificationDto[];
  @ApiProperty({ type: PaginationMetaDto }) meta!: PaginationMetaDto;
  @ApiProperty({
    description: 'All your unread notifications, not only this page',
  })
  unreadCount!: number;
}

export class UnreadCountDto {
  @ApiProperty() unreadCount!: number;
}
