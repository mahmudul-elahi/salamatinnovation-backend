import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class EmailTemplateQueryDto {
  @ApiPropertyOptional({ example: 'auth', description: 'Only this group' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  group?: string;
}

export class EmailTemplateSummaryDto {
  @ApiProperty({ example: 'auth.password_reset_otp' }) key!: string;
  @ApiProperty({ example: 'auth' }) group!: string;
  @ApiProperty({ example: 'Password reset code' }) name!: string;
  @ApiProperty({ example: 'Sent when someone asks to reset their password.' })
  description!: string;
  @ApiProperty({ description: 'An administrator saved their own version' })
  customized!: boolean;
  @ApiProperty({ type: Date, nullable: true }) updatedAt!: Date | null;
}

export class EmailTemplateListDto {
  @ApiProperty({ type: [EmailTemplateSummaryDto] })
  items!: EmailTemplateSummaryDto[];
}

export class EmailTemplateTagDto {
  @ApiProperty({ example: 'otp', description: 'Written as {otp}' })
  name!: string;
  @ApiProperty() description!: string;
  @ApiProperty({ description: 'Value used by the preview' }) sample!: string;
  @ApiProperty({ description: 'The email must contain it' }) required!: boolean;
  @ApiProperty({ description: 'Usable in every email (company details)' })
  common!: boolean;
}

class EditorDto {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}

export class EmailTemplateDto extends EmailTemplateSummaryDto {
  @ApiProperty({ type: [EmailTemplateTagDto] }) tags!: EmailTemplateTagDto[];
  @ApiProperty({ description: 'The subject in use' }) subject!: string;
  @ApiProperty({ description: 'The HTML body in use, with {placeholders}' })
  body!: string;
  @ApiProperty() defaultSubject!: string;
  @ApiProperty() defaultBody!: string;
  @ApiProperty({ type: EditorDto, nullable: true })
  updatedBy!: EditorDto | null;
}

export class UpdateEmailTemplateDto {
  @ApiProperty({ example: 'Your {app_name} password reset code' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  subject!: string;

  @ApiProperty({
    description:
      "HTML placed inside the shared layout. Use only the template's placeholders; scripts, forms, frames and event handlers are refused.",
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(100_000)
  body!: string;
}

export class PreviewEmailTemplateDto {
  @ApiPropertyOptional({
    description: 'Unsaved subject; the current one if left out',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(300)
  subject?: string;

  @ApiPropertyOptional({
    description: 'Unsaved body; the current one if left out',
  })
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100_000)
  body?: string;
}

export class RenderedEmailDto {
  @ApiProperty() subject!: string;
  @ApiProperty({ description: 'The whole email, layout included' })
  html!: string;
  @ApiProperty({ description: 'The plain-text part' }) text!: string;
}
