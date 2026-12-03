import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsString, MaxLength } from 'class-validator';

const trim = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() : value;

export class SendTestMailDto {
  @ApiProperty({ example: 'you@example.com' })
  @Transform(trim)
  @IsEmail()
  @MaxLength(190)
  to!: string;

  @ApiPropertyOptional({ example: 'Test email' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(190)
  subject?: string;

  @ApiPropertyOptional({ example: 'If you can read this, email works.' })
  @Transform(trim)
  @IsOptional()
  @IsString()
  @MaxLength(5000)
  message?: string;
}

export class MailStatusDto {
  @ApiProperty({
    description: 'Mail can be sent: password resets and notices work',
  })
  configured!: boolean;

  @ApiProperty({
    enum: ['settings', 'environment', 'console', 'none'],
    description:
      'Where mail goes: the SMTP server in these settings, the one in the server environment, the server log (development only), or nowhere',
  })
  route!: 'settings' | 'environment' | 'console' | 'none';
}

export class TestMailSentDto extends MailStatusDto {}
